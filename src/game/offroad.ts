/**
 * OFF-ROAD EXPANSION — pure maths (no three.js): the 6 guardrail gaps of the PINE FOREST HIGHWAY, two interconnected winding DIRT TRAILS
 * (+ a crossover link and a summit link), the MOUNTAIN massif with its SWITCHBACK ROAD and scenic summit turnouts.
 *
 * It plugs into route.ts through `hooks` (terrain carving + the drivable-corridor signed distance), so every existing consumer of
 * `terrainH` / `routeGroundH` / `routeSdFree` (terrain mesh, car + walker ground height, world-edge collision) sees the new terrain.
 */
import { samples, HW, BULB, ISLAND, terrainBase, naturalH, queryRoute, hooks } from './route';
import { fbm, ridged } from './noise';
import { erodeRegion } from './erosion';

const ss = (a: number, b: number, v: number) => { const u = Math.min(1, Math.max(0, (v - a) / (b - a))); return u * u * (3 - 2 * u); };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export interface TPt { x: number; y: number; z: number; nx: number; nz: number; tx: number; tz: number; s: number }
export interface Track { id: string; name: string; kind: 'dirt' | 'road'; hw: number; free: number; flat: number; blend: number; drop: number; pts: TPt[]; len: number }
export interface Pad { x: number; z: number; y: number; r: number; paved: boolean; carve: boolean; name: string; tx: number; tz: number; slope: number }
/** pad surface height: a plane that follows the road grade along the road's tangent */
export const padY = (p: Pad, x: number, z: number) => p.y + p.slope * ((x - p.x) * p.tx + (z - p.z) * p.tz);
export interface Gap { id: number; label: string; trail: string; s: number; side: 1 | -1; jc: number; x: number; z: number; y: number; nx: number; nz: number; tx: number; tz: number }

export const DIRT_HW = 3.25; // dirt & gravel surface half-width (6.5 m wide)
export const DIRT_FREE = 4.8; // drivable half-width (the pines are cleared to 5 m from the centre-line)
export const TREE_CLEAR = 5.0;
export const MT_HW = 5.0; // mountain road half-width (paved 4.4 + gravel verge)
export const MT_FREE = 5.1;

/* ------------------------------------------------------------------ path helpers */
export type V2 = [number, number];
function centripetal(p0: V2, p1: V2, p2: V2, p3: V2, t: number): V2 {
  const dd = (a: V2, b: V2) => Math.max(Math.pow(Math.hypot(a[0] - b[0], a[1] - b[1]), 0.5), 1e-3);
  const t0 = 0, t1 = t0 + dd(p0, p1), t2 = t1 + dd(p1, p2), t3 = t2 + dd(p2, p3);
  const tt = lerp(t1, t2, t);
  const mix = (a: V2, b: V2, ta: number, tb: number): V2 => { const u = (tt - ta) / (tb - ta); return [lerp(a[0], b[0], u), lerp(a[1], b[1], u)]; };
  const A1 = mix(p0, p1, t0, t1), A2 = mix(p1, p2, t1, t2), A3 = mix(p2, p3, t2, t3);
  const B1 = mix(A1, A2, t0, t2), B2 = mix(A2, A3, t1, t3);
  return mix(B1, B2, t1, t2);
}
/** smooth Catmull-Rom curve through the control points, dense (one point per ~0.5 m) */
export function spline(ctrl: V2[]): V2[] {
  const out: V2[] = [];
  for (let i = 0; i < ctrl.length - 1; i++) {
    const p0 = ctrl[Math.max(0, i - 1)], p1 = ctrl[i], p2 = ctrl[i + 1], p3 = ctrl[Math.min(ctrl.length - 1, i + 2)];
    const n = Math.max(2, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 0.5));
    for (let k = 0; k < n; k++) out.push(centripetal(p0, p1, p2, p3, k / n));
  }
  out.push(ctrl[ctrl.length - 1]);
  return out;
}
/** polyline through corner points with circular fillets (hairpins) */
function fillets(corners: V2[], radii: number[]): V2[] {
  const out: V2[] = [corners[0]];
  for (let i = 1; i < corners.length - 1; i++) {
    const A = corners[i - 1], C = corners[i], B = corners[i + 1], r = radii[i];
    let d1x = C[0] - A[0], d1z = C[1] - A[1]; const l1 = Math.hypot(d1x, d1z); d1x /= l1; d1z /= l1;
    let d2x = B[0] - C[0], d2z = B[1] - C[1]; const l2 = Math.hypot(d2x, d2z); d2x /= l2; d2z /= l2;
    const alpha = Math.acos(Math.max(-1, Math.min(1, d1x * d2x + d1z * d2z)));
    if (alpha < 1e-3 || r <= 0) { out.push(C); continue; }
    const T = r * Math.tan(alpha / 2);
    const bx = d2x - d1x, bz = d2z - d1z, bl = Math.hypot(bx, bz);
    const cdist = r / Math.cos(alpha / 2);
    const cx = C[0] + (bx / bl) * cdist, cz = C[1] + (bz / bl) * cdist;
    const a0 = Math.atan2(C[1] - d1z * T - cz, C[0] - d1x * T - cx);
    const turn = d1x * d2z - d1z * d2x;
    const sweep = Math.sign(turn) * alpha;
    const n = Math.max(3, Math.ceil(alpha / 0.08));
    for (let k = 0; k <= n; k++) { const a = a0 + (sweep * k) / n; out.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]); }
  }
  out.push(corners[corners.length - 1]);
  return out;
}
export function resample(poly: V2[], step: number): V2[] {
  const out: V2[] = [poly[0]];
  let carry = 0;
  for (let i = 0; i < poly.length - 1; i++) {
    const a = poly[i], b = poly[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1e-6) continue;
    let d = step - carry;
    while (d <= L) { out.push([lerp(a[0], b[0], d / L), lerp(a[1], b[1], d / L)]); d += step; }
    carry = L - (d - step);
  }
  const last = poly[poly.length - 1], e = out[out.length - 1];
  if (Math.hypot(last[0] - e[0], last[1] - e[1]) > 0.6) out.push(last);
  return out;
}
function frame(xz: V2[], ys: number[]): TPt[] {
  const pts: TPt[] = [];
  let s = 0;
  for (let i = 0; i < xz.length; i++) {
    const a = xz[Math.max(0, i - 1)], b = xz[Math.min(xz.length - 1, i + 1)];
    let tx = b[0] - a[0], tz = b[1] - a[1]; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    if (i > 0) s += Math.hypot(xz[i][0] - xz[i - 1][0], xz[i][1] - xz[i - 1][1]);
    pts.push({ x: xz[i][0], y: ys[i], z: xz[i][1], nx: -tz, nz: tx, tx, tz, s });
  }
  return pts;
}
function smoothY(y: number[], R: number, passes: number): number[] {
  let cur = y;
  for (let p = 0; p < passes; p++) {
    const nxt = cur.slice();
    for (let i = 0; i < cur.length; i++) {
      let sum = 0, c = 0;
      for (let k = -R; k <= R; k++) { const j = i + k; if (j >= 0 && j < cur.length) { sum += cur[j]; c++; } }
      nxt[i] = sum / c;
    }
    cur = nxt;
  }
  return cur;
}

/* ------------------------------------------------------------------ the 6 guardrail gaps */
function gapAt(id: number, label: string, trail: string, s: number, side: 1 | -1): Gap {
  const jc = Math.round((s - HW.s0) / HW.step), p = samples[jc];
  return { id, label, trail, s: p.s, side, jc, x: p.x, z: p.z, y: p.y, nx: p.nx * side, nz: p.nz * side, tx: p.tx, tz: p.tz };
}
export const GAPS: Gap[] = [
  gapAt(1, 'TRAIL A', 'NORTH RIDGE TRAIL', 380, 1),
  gapAt(2, 'TRAIL A', 'NORTH RIDGE TRAIL', 900, 1),
  gapAt(3, 'TRAIL B', 'SOUTH CREEK TRAIL', 270, -1),
  gapAt(4, 'TRAIL B', 'SOUTH CREEK TRAIL', 1020, -1),
  gapAt(5, 'CROSSOVER', 'CROSSOVER LINK', 620, 1),
  gapAt(6, 'CROSSOVER', 'CROSSOVER LINK', 620, -1),
];
export const GAP_HALF = 2; // rail samples skipped on each side of the centre sample (12 m opening at 3 m spacing)
const gapPt = (g: Gap, lat: number): V2 => [g.x + g.nx * lat, g.z + g.nz * lat];

/* ------------------------------------------------------------------ the mountain + switchback road */
export const MT = { cx: -2610, z0: -392, xa: -2700, xb: -2520, legDz: 34, legs: 9, r: 17, grade: 0.075, nat: 20 };
const legZ = (k: number) => -400 - MT.legDz * k;
const mtnXZ: V2[] = (() => {
  const corners: V2[] = [[BULB.x, BULB.z - 10], [BULB.x, legZ(0)]];
  const radii: number[] = [0, 14];
  for (let k = 0; k < MT.legs - 1; k++) {
    const east = k % 2 === 0;
    corners.push([east ? MT.xb : MT.xa, legZ(k)], [east ? MT.xb : MT.xa, legZ(k + 1)]);
    radii.push(MT.r, MT.r);
  }
  const lastEast = (MT.legs - 1) % 2 === 0;
  corners.push([lastEast ? MT.xb - 12 : MT.xa + 12, legZ(MT.legs - 1)]); radii.push(0);
  return resample(fillets(corners, radii), 3);
})();
const mtnTrack: Track = (() => {
  let s = 0;
  const ys = mtnXZ.map((p, i) => { if (i) s += Math.hypot(p[0] - mtnXZ[i - 1][0], p[1] - mtnXZ[i - 1][1]); return BULB.y + MT.grade * Math.max(0, s - 14); });
  const pts = frame(mtnXZ, ys);
  return { id: 'M', name: 'MOUNTAIN SWITCHBACKS', kind: 'road', hw: MT_HW, free: MT_FREE, flat: MT_HW + 3.2, blend: 13, drop: 0.3, pts, len: pts[pts.length - 1].s };
})();
/** the track sample nearest to a world point */
function nearestPt(t: Track, x: number, z: number) {
  let best = 1e18, bi = 0;
  t.pts.forEach((p, i) => { const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < best) { best = d; bi = i; } });
  return t.pts[bi];
}

/** mountain surface rise (m above the natural hills) along the climb axis u (= metres north of the turnaround road start) */
const RISE: [number, number][] = (() => {
  const nodes: [number, number][] = [[-70, 0], [-14, 0]];
  for (let k = 0; k < MT.legs; k++) nodes.push([MT.z0 - legZ(k), nearestPt(mtnTrack, MT.cx, legZ(k)).y - MT.nat]);
  const top = nodes[nodes.length - 1][1], u8 = nodes[nodes.length - 1][0];
  nodes.push([u8 + 48, top + 16], [u8 + 100, top + 33], [u8 + 150, top + 24], [u8 + 215, top + 6], [u8 + 300, 0]);
  return nodes;
})();
export const SUMMIT = (() => { const p = mtnTrack.pts[mtnTrack.pts.length - 1]; return { x: p.x, z: p.z, y: p.y }; })();
function riseU(u: number): number {
  if (u <= RISE[0][0] || u >= RISE[RISE.length - 1][0]) return 0;
  let i = 0;
  while (i < RISE.length - 2 && u > RISE[i + 1][0]) i++;
  const [u0, r0] = RISE[i], [u1, r1] = RISE[i + 1], t = (u - u0) / (u1 - u0);
  return lerp(r0, r1, 0.5 * t + 0.5 * ss(0, 1, t));
}
/** 0..1 horizontal footprint of the massif */
export function mtnWeight(x: number, z: number): number {
  const u = MT.z0 - z;
  if (u < -70 || u > 620) return 0;
  return (1 - ss(95, 165, Math.abs(x - MT.cx))) * ss(-70, -10, u) * (1 - ss(250, 620, u));
}
export function mtnRise(x: number, z: number): number {
  const m = 1 - ss(95, 165, Math.abs(x - MT.cx));
  if (m <= 0) return 0;
  const u = MT.z0 - z;
  if (u < -70 || u > RISE[RISE.length - 1][0]) return 0;
  const r = riseU(u);
  if (r <= 0) return 0;
  // craggy ridges: domain-warped ridged-multifractal FBM sculpts crests, gullies and eroded faces on the upper slopes
  const wx = x + 15 * (fbm(x / 42 + 1.7, z / 42 - 3.3, 2) - 0.5) * 2, wz = z + 15 * (fbm(x / 42 - 8.1, z / 42 + 5.9, 2) - 0.5) * 2;
  const ridge = ridged(wx / 48, wz / 48, 5);
  const rock = fbm(x / 7.5 + 2, z / 7.5 - 5, 3); // fine fractured-rock relief
  const bench = Math.sin((r + ridge * 14) * 0.55) * 0.9; // weak stratified ledges
  const crag = (Math.pow(Math.min(1, ridge * 1.35), 1.9) * (13 + r * 0.2) + (rock - 0.5) * 4.4 + bench) * ss(8, 36, r);
  return (r + crag) * m;
}
const natH = (x: number, z: number) => terrainBase(x, z) + mtnRise(x, z);

/* ------------------------------------------------------------------ dirt trails */
function dirtTrack(id: string, name: string, ctrl: V2[], y0: number, y1: number, gentle = false): Track {
  const xz = resample(spline(ctrl), 3);
  const n = xz.length - 1;
  let ys = xz.map((p, i) => (gentle ? lerp(y0, y1, i / n) : natH(p[0], p[1])));
  ys = smoothY(ys, 5, 3);
  // pin both ends to the road they join: the correction fades out over the first / last 45 m
  const e0 = y0 - ys[0], e1 = y1 - ys[n];
  let len = 0; const cum = xz.map((p, i) => (i ? (len += Math.hypot(p[0] - xz[i - 1][0], p[1] - xz[i - 1][1])) : 0));
  ys = ys.map((y, i) => y + e0 * (1 - ss(0, 45, cum[i])) + e1 * (1 - ss(0, 45, len - cum[i])));
  const pts = frame(xz, ys);
  return { id, name, kind: 'dirt', hw: DIRT_HW, free: DIRT_FREE, flat: DIRT_HW + 3.2, blend: 9, drop: 0.2, pts, len: pts[pts.length - 1].s };
}
const G = GAPS;
const hy = (g: Gap) => g.y - 0.02;
const TRAIL_A = dirtTrack('A', 'NORTH RIDGE TRAIL', [
  gapPt(G[0], 4.5), gapPt(G[0], 18),
  [-1730, -322], [-1702, -372], [-1706, -440], [-1750, -510], [-1830, -548], [-1900, -590], [-1945, -607], [-1985, -622],
  [-2060, -582], [-2092, -522], [-2140, -472], [-2200, -440], [-2270, -420], [-2275, -380], [-2250, -346],
  gapPt(G[1], 22), gapPt(G[1], 4.5),
], hy(G[0]), hy(G[1]));
const TRAIL_B = dirtTrack('B', 'SOUTH CREEK TRAIL', [
  gapPt(G[2], 4.5), gapPt(G[2], 18),
  [-1696, -184], [-1722, -136], [-1770, -80], [-1830, -30], [-1890, 0], [-1950, 60], [-2020, 108], [-2100, 120], [-2170, 72],
  [-2222, 0], [-2252, -70], [-2290, -140], [-2306, -205],
  gapPt(G[3], 22), gapPt(G[3], 4.5),
], hy(G[2]), hy(G[3]));
const TRAIL_X1 = dirtTrack('X1', 'CROSSOVER LINK', [
  gapPt(G[4], 4.5), gapPt(G[4], 18), [-1953, -470], [-1960, -520], [-1962, -570], [-1945, -607],
], hy(G[4]), natH(-1945, -607));
const TRAIL_X2 = dirtTrack('X2', 'CROSSOVER LINK', [
  gapPt(G[5], 4.5), gapPt(G[5], 18), [-1962, -370], [-1955, -310], [-1935, -250], [-1925, -190], [-1915, -100], [-1890, 0],
], hy(G[5]), natH(-1890, 0));
const hairpin0 = (() => { let b = mtnTrack.pts[0]; for (const p of mtnTrack.pts) if (p.z < -405 && p.z > -430 && p.x > b.x) b = p; return b; })();
const TRAIL_L = dirtTrack('L', 'SUMMIT LINK TRAIL', [
  [-2270, -420], [-2326, -444], [-2392, -428], [-2450, -442], [-2492, -424], [hairpin0.x + 2.5, hairpin0.z],
], natH(-2270, -420), hairpin0.y, true);

export const DIRT_TRACKS: Track[] = [TRAIL_A, TRAIL_B, TRAIL_X1, TRAIL_X2, TRAIL_L];
export const TRACKS: Track[] = [...DIRT_TRACKS, mtnTrack];
export const MTN_ROAD = mtnTrack;

/* ------------------------------------------------------------------ turnouts / lookouts */
export const PADS: Pad[] = [];
for (const g of GAPS) { const [px, pz] = gapPt(g, 7.1); PADS.push({ x: px, z: pz, y: g.y, r: 6.6, paved: false, carve: false, name: `GAP ${g.id}`, tx: g.tx, tz: g.tz, slope: 0 }); }
[3, 5, 7].forEach((k, i) => {
  const p = nearestPt(mtnTrack, MT.cx + (i - 1) * 18, legZ(k));
  PADS.push({ x: p.x, z: p.z - (MT_HW + 5.4), y: p.y, r: 8, paved: true, carve: true, name: `SCENIC TURNOUT ${i + 1}`, tx: p.tx, tz: p.tz, slope: MT.grade }); // on the uphill (north) side of the leg
});
{
  const e = mtnTrack.pts[mtnTrack.pts.length - 1];
  PADS.push({ x: SUMMIT.x, z: SUMMIT.z, y: SUMMIT.y, r: 13.5, paved: true, carve: true, name: 'SUMMIT LOOKOUT', tx: e.tx, tz: e.tz, slope: MT.grade });
}
export const SUMMIT_PAD = PADS[PADS.length - 1];

/* ------------------------------------------------------------------ spatial hash of the track segments */
interface Seg { t: Track; a: TPt; b: TPt }
const CELL = 32;
const grid = new Map<number, Seg[]>();
const cellKey = (cx: number, cz: number) => (cx + 4096) * 8192 + (cz + 4096);
for (const t of TRACKS)
  for (let i = 0; i < t.pts.length - 1; i++) {
    const a = t.pts[i], b = t.pts[i + 1];
    const k = cellKey(Math.floor((a.x + b.x) / 2 / CELL), Math.floor((a.z + b.z) / 2 / CELL));
    let arr = grid.get(k);
    if (!arr) grid.set(k, (arr = []));
    arr.push({ t, a, b });
  }

const SD = { d: 0, t: 0 };
function segDist(s: Seg, x: number, z: number) {
  const vx = s.b.x - s.a.x, vz = s.b.z - s.a.z;
  let t = ((x - s.a.x) * vx + (z - s.a.z) * vz) / (vx * vx + vz * vz);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = x - (s.a.x + vx * t), dz = z - (s.a.z + vz * t);
  SD.d = Math.hypot(dx, dz); SD.t = t;
  return SD;
}

/* particle-based hydraulic + thermal erosion of the massif (built lazily on the first terrain query) */
let erosionFn: ((x: number, z: number) => number) | null = null;
export function mtnErosion(x: number, z: number): number {
  if (x < MT.cx - 170 || x > MT.cx + 170 || z < MT.z0 - 600 || z > MT.z0 + 60) return 0;
  erosionFn ??= erodeRegion(
    MT.cx - 170, MT.z0 - 600, MT.cx + 170, MT.z0 + 60, 2.5,
    (px, pz) => naturalH(px, pz) + mtnRise(px, pz),
    (px, pz) => ss(2, 18, mtnRise(px, pz)),
  );
  return erosionFn(x, z);
}

/** terrain hook: mountain rise + trail / mountain-road benches + flat turnouts */
function carve(x: number, z: number, hBase: number): number {
  if (x > ISLAND.xE + 30) return hBase;
  let h = hBase + mtnRise(x, z) + mtnErosion(x, z);
  const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
  let W = 0, num = 0, den = 0;
  for (let a = -1; a <= 1; a++)
    for (let b = -1; b <= 1; b++) {
      const arr = grid.get(cellKey(cx + a, cz + b));
      if (!arr) continue;
      for (const s of arr) {
        const R = s.t.flat + s.t.blend;
        if (Math.abs(x - s.a.x) > R + 6 || Math.abs(z - s.a.z) > R + 6) continue;
        const r = segDist(s, x, z);
        if (r.d >= R) continue;
        const w = 1 - ss(s.t.flat, R, r.d), w3 = w * w * w;
        num += w3 * (lerp(s.a.y, s.b.y, r.t) - s.t.drop); den += w3;
        if (w > W) W = w;
      }
    }
  for (const p of PADS) {
    if (!p.carve) continue;
    const R = p.r + 1.5 + 10;
    if (Math.abs(x - p.x) > R || Math.abs(z - p.z) > R) continue;
    const d = Math.hypot(x - p.x, z - p.z);
    if (d >= R) continue;
    const w = 1 - ss(p.r + 1.5, R, d), w3 = w * w * w;
    num += w3 * (padY(p, x, z) - 0.28); den += w3;
    if (w > W) W = w;
  }
  if (W > 0 && den > 0) h = lerp(h, num / den, W);
  return h;
}

/** distance (m) from a point to the nearest DIRT-trail centre-line (1e9 when farther than ~40 m) */
export function dirtDist(x: number, z: number): number {
  const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
  let best = 1e9;
  for (let a = -1; a <= 1; a++)
    for (let b = -1; b <= 1; b++) {
      const arr = grid.get(cellKey(cx + a, cz + b));
      if (!arr) continue;
      for (const s of arr) {
        if (s.t.kind !== 'dirt') continue;
        if (Math.abs(x - s.a.x) > 40 || Math.abs(z - s.a.z) > 40) continue;
        const d = segDist(s, x, z).d;
        if (d < best) best = d;
      }
    }
  return best;
}
/** distance to the mountain road centre-line (1e9 when far) */
export function mtnRoadDist(x: number, z: number): number {
  if (x > MT.xb + 60 || x < MT.xa - 40 || z > BULB.z + 30 || z < legZ(MT.legs - 1) - 40) return 1e9;
  const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
  let best = 1e9;
  for (let a = -1; a <= 1; a++)
    for (let b = -1; b <= 1; b++) {
      const arr = grid.get(cellKey(cx + a, cz + b));
      if (!arr) continue;
      for (const s of arr) { if (s.t.kind !== 'road') continue; const d = segDist(s, x, z).d; if (d < best) best = d; }
    }
  return best;
}

/** signed distance to the drivable region added by this module: dirt trails, mountain road, turnouts, gap mouths (negative = inside) */
function offSd(x: number, z: number): number {
  let sd = 1e9;
  const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
  for (let a = -1; a <= 1; a++)
    for (let b = -1; b <= 1; b++) {
      const arr = grid.get(cellKey(cx + a, cz + b));
      if (!arr) continue;
      for (const s of arr) {
        if (Math.abs(x - s.a.x) > 30 || Math.abs(z - s.a.z) > 30) continue;
        const d = segDist(s, x, z).d - s.t.free;
        if (d < sd) sd = d;
      }
    }
  for (const p of PADS) {
    if (Math.abs(x - p.x) > p.r + 40 || Math.abs(z - p.z) > p.r + 40) continue;
    const d = Math.hypot(x - p.x, z - p.z) - p.r;
    if (d < sd) sd = d;
  }
  return sd;
}
/** drivable-region distance WITHOUT the mountain road itself (opens the mountain guardrails at junctions / turnouts) */
export function sdOthers(x: number, z: number): number {
  let sd = 1e9;
  for (const t of DIRT_TRACKS) {
    for (let i = 0; i < t.pts.length - 1; i++) {
      const p = t.pts[i];
      if (Math.abs(p.x - x) > 24 || Math.abs(p.z - z) > 24) continue;
      const q = t.pts[i + 1], vx = q.x - p.x, vz = q.z - p.z;
      let u = ((x - p.x) * vx + (z - p.z) * vz) / (vx * vx + vz * vz); u = u < 0 ? 0 : u > 1 ? 1 : u;
      sd = Math.min(sd, Math.hypot(x - (p.x + vx * u), z - (p.z + vz * u)) - t.free);
    }
  }
  for (const p of PADS) { if (!p.paved) continue; sd = Math.min(sd, Math.hypot(x - p.x, z - p.z) - p.r); }
  return sd;
}

hooks.carve = carve;
hooks.sd = offSd;

/* ------------------------------------------------------------------ queries used by the game */
/** true on the island (the pine forest, off-road trails and mountains) */
export function inWild(x: number, z: number): boolean {
  return x < -1425 && x > ISLAND.xW - 20 && z > ISLAND.zN && z < ISLAND.zS && naturalH(x, z) > 0.6;
}
/** 1 on dirt / gravel / forest floor (dust is kicked up), 0 on asphalt */
export function loose(x: number, z: number): number {
  if (x > -1415 || x < ISLAND.xW) return 0;
  const q = queryRoute(x, z);
  if (q && q.d <= q.hwP + 0.15) return 0;
  if (Math.hypot(x - BULB.x, z - BULB.z) <= BULB.r + 0.15) return 0;
  if (mtnRoadDist(x, z) <= MT_HW - 0.6) return 0;
  for (const p of PADS) if (p.paved && Math.hypot(x - p.x, z - p.z) <= p.r) return 0;
  if (q && q.d < q.hw + 3) return 1;
  return 1; // free roam: the whole forest floor / meadow / mountain slope is loose ground
}
/** should a pine stand here? false near the trails (5 m clear of the centre-line), the mountain road and the turnouts */
export function treeBlocked(x: number, z: number, canopy: number): boolean {
  if (mtnWeight(x, z) > 0) {
    if (mtnRoadDist(x, z) < MT_HW + 2.2 + canopy) return true;
    for (const p of PADS) if (p.carve && Math.hypot(x - p.x, z - p.z) < p.r + 3 + canopy) return true;
  }
  if (dirtDist(x, z) < TREE_CLEAR + canopy * 0.35) return true;
  for (const p of PADS) if (!p.carve && Math.hypot(x - p.x, z - p.z) < p.r + 1 + canopy * 0.4) return true;
  return false;
}

/* ------------------------------------------------------------------ map data (minimap + full map) */
const thin = (t: Track, k: number) => t.pts.filter((_, i) => i % k === 0 || i === t.pts.length - 1).map((p) => [p.x, p.z] as [number, number]);
const pinPt = mtnTrack.pts[Math.floor(mtnTrack.pts.length * 0.45)];
export const OFFROAD_MAP = {
  trails: DIRT_TRACKS.map((t) => ({ id: t.id, name: t.name, path: thin(t, 2), hw: DIRT_HW })),
  mountain: { name: 'MOUNTAIN SWITCHBACKS', path: thin(mtnTrack, 1), hw: MT_HW, cx: MT.cx, peakZ: legZ(MT.legs - 1) - 100 },
  pads: PADS.filter((p) => p.paved).map((p) => ({ x: p.x, z: p.z, r: p.r, name: p.name })),
  gaps: GAPS.map((g) => ({ id: g.id, x: g.x + g.nx * 7, z: g.z + g.nz * 7, label: g.label })),
  summit: { x: SUMMIT.x, z: SUMMIT.z, name: 'SUMMIT LOOKOUT' },
  pin: { x: pinPt.x, z: pinPt.z, name: 'MOUNTAIN SWITCHBACKS' },
};
