/**
 * WINDING MOUNTAIN RIVERS + TIMBER BRIDGES — pure maths (no three.js).
 *
 *  - two scenic streams wind down through the forest valleys and out into the ocean (smooth carved beds, mossy banks)
 *  - wherever a stream crosses the paved forest highway or a dirt trail a rustic timber bridge carries the road over it
 *
 * It plugs into route.ts through `hooks` (terrain carving + bridge-deck ground height), so every consumer of `terrainH` /
 * `routeGroundH` (terrain mesh, car + walker ground height) sees the new beds and decks.
 */
import { hooks, terrainH, naturalH, ISLAND, samples, HW } from './route';
import { DIRT_TRACKS, spline, resample, type V2 } from './offroad';
import { vnoise } from './noise';

const ss = (a: number, b: number, v: number) => { const u = Math.min(1, Math.max(0, (v - a) / (b - a))); return u * u * (3 - 2 * u); };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** polynomial smooth minimum */
const smin = (a: number, b: number, k: number) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };

export interface RPt { x: number; z: number; y: number; nx: number; nz: number; tx: number; tz: number; s: number; hw: number; slope: number }
export interface River { id: string; name: string; hw: number; pts: RPt[]; len: number }
export interface Bridge {
  id: number; name: string; river: string; kind: 'highway' | 'trail';
  x: number; z: number; // deck centre
  tx: number; tz: number; nx: number; nz: number; // deck axis (along the road) + lateral
  Lh: number; // half length of the level deck
  ramp: number; // approach ramp length beyond each end
  hw: number; // deck half-width
  yA: number; yB: number; // deck surface height at u = -Lh / +Lh
  gA: number; gB: number; // ground height where the ramps meet the road
  wy: number; // water surface under the deck
  angle: number; // sin of the crossing angle
}

export const BANK = 5.2; // width of the carved bank slope beyond the waterline
const SLOPE = 0.5; // bank gradient
const DEPTH = 0.72; // mid-stream depth (shallow enough to splash through)

/* ------------------------------------------------------------------ river centre lines */
/** every stream starts at a spring and follows the island's real drainage (steepest descent over the depression-filled terrain) to the sea */
const DEFS: { id: string; name: string; hw: number; src: V2; amp: number; wl: number; ph: number }[] = [
  { id: 'W', name: 'WHISPER CREEK', hw: 4.3, amp: 11, wl: 120, ph: 0.6, src: [-2396, -214] }, // foothill springs -> under the forest highway -> under the north-ridge trail twice -> northern sea
  { id: 'S', name: 'SOUTHFORK RIVER', hw: 4.8, amp: 13, wl: 105, ph: 2.1, src: [-2120, 220] }, // highland springs -> down the south valley -> southern sea
];

const GX0 = -2560, GX1 = -1700, GZ0 = -1120, GZ1 = 800, GS = 10;
const GNX = Math.ceil((GX1 - GX0) / GS) + 1, GNZ = Math.ceil((GZ1 - GZ0) / GS) + 1;
const D8: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
/** priority-flood depression filling (Planchon / Barnes): a surface where every cell drains to the sea */
const FILLED: Float32Array = (() => {
  const H = new Float32Array(GNX * GNZ), F = new Float32Array(GNX * GNZ).fill(1e9), done = new Uint8Array(GNX * GNZ);
  for (let j = 0; j < GNZ; j++) for (let i = 0; i < GNX; i++) H[j * GNX + i] = terrainH(GX0 + i * GS, GZ0 + j * GS);
  const heap: number[] = [], hk: number[] = [];
  const push = (k: number, d: number) => { heap.push(k); hk.push(d); let c = heap.length - 1; while (c > 0) { const p = (c - 1) >> 1; if (hk[p] <= hk[c]) break; [heap[p], heap[c]] = [heap[c], heap[p]]; [hk[p], hk[c]] = [hk[c], hk[p]]; c = p; } };
  const pop = () => {
    const k = heap[0], lk = heap.pop()!, ld = hk.pop()!;
    if (heap.length) { heap[0] = lk; hk[0] = ld; let c = 0; for (;;) { const l = 2 * c + 1, r = l + 1; let m = c; if (l < heap.length && hk[l] < hk[m]) m = l; if (r < heap.length && hk[r] < hk[m]) m = r; if (m === c) break; [heap[m], heap[c]] = [heap[c], heap[m]]; [hk[m], hk[c]] = [hk[c], hk[m]]; c = m; } }
    return k;
  };
  for (let j = 0; j < GNZ; j++) for (let i = 0; i < GNX; i++) {
    const k = j * GNX + i;
    if (naturalH(GX0 + i * GS, GZ0 + j * GS) < 0.2 || i === 0 || j === 0 || i === GNX - 1 || j === GNZ - 1) { F[k] = H[k]; done[k] = 1; push(k, F[k]); }
  }
  while (heap.length) {
    const k = pop(), ci = k % GNX, cj = (k / GNX) | 0;
    for (const [dx, dz] of D8) {
      const ni = ci + dx, nj = cj + dz;
      if (ni < 0 || nj < 0 || ni >= GNX || nj >= GNZ) continue;
      const kk = nj * GNX + ni;
      if (done[kk]) continue;
      done[kk] = 1; F[kk] = Math.max(H[kk], F[k] + 0.002 * Math.hypot(dx, dz)); push(kk, F[kk]);
    }
  }
  return F;
})();
/** follow the steepest descent from a spring to the shoreline */
function drain(src: V2): V2[] {
  let i = Math.round((src[0] - GX0) / GS), j = Math.round((src[1] - GZ0) / GS);
  const out: V2[] = [];
  for (let n = 0; n < 700; n++) {
    const k = j * GNX + i;
    out.push([GX0 + i * GS, GZ0 + j * GS]);
    if (naturalH(GX0 + i * GS, GZ0 + j * GS) < 0.2) break;
    let bs = 0, bi = -1, bj = -1;
    for (const [dx, dz] of D8) {
      const ni = i + dx, nj = j + dz;
      if (ni < 0 || nj < 0 || ni >= GNX || nj >= GNZ) continue;
      const sl = (FILLED[k] - FILLED[nj * GNX + ni]) / Math.hypot(dx, dz);
      if (sl > bs) { bs = sl; bi = ni; bj = nj; }
    }
    if (bi < 0) break;
    i = bi; j = bj;
  }
  out[0] = src;
  return out;
}

/* ------------------------------------------------------------------ build the paths (BEFORE the carve hook is installed) */
interface Raw { def: (typeof DEFS)[number]; xz: V2[] }
const raws: Raw[] = DEFS.map((def) => {
  let poly = drain(def.src);
  // smooth the grid zig-zag into lazy meanders (moving average)
  for (let pass = 0; pass < 4; pass++) {
    poly = poly.map((p, i) => {
      if (i < 1 || i > poly.length - 2) return p;
      let sx = 0, sz = 0, c = 0;
      for (let k = -3; k <= 3; k++) { const q = poly[Math.min(poly.length - 1, Math.max(0, i + k))]; sx += q[0]; sz += q[1]; c++; }
      return [sx / c, sz / c] as V2;
    });
  }
  const ctrl: V2[] = poly.filter((_, i) => i % 2 === 0 || i === poly.length - 1);
  let xz = resample(spline(ctrl), 3);
  // lazy meanders: a sine swing of the centre line (calm at the spring and at the river mouth)
  {
    const L = xz.length * 3, base = xz.map((p) => [p[0], p[1]] as V2);
    xz = base.map((p, i) => {
      const a = base[Math.max(0, i - 1)], b = base[Math.min(base.length - 1, i + 1)];
      let tx = b[0] - a[0], tz = b[1] - a[1]; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
      const sdist = i * 3, env = ss(0, 90, sdist) * (1 - ss(L - 140, L - 20, sdist));
      const off = def.amp * env * (Math.sin((sdist / def.wl) * 6.283 + def.ph) + 0.35 * Math.sin((sdist / (def.wl * 0.43)) * 6.283 + def.ph * 2.3));
      return [p[0] - tz * off, p[1] + tx * off] as V2;
    });
  }
  // stop at the shoreline
  let cut = -1;
  for (let i = 8; i < xz.length; i++) if (naturalH(xz[i][0], xz[i][1]) < -0.25) { cut = Math.min(xz.length - 1, i + 2); break; }
  if (cut > 0) xz = xz.slice(0, cut + 1);
  return { def, xz };
});

/* ------------------------------------------------------------------ crossings with the highway + dirt trails */
interface Cross { ri: number; i: number; t: number; x: number; z: number; kind: 'highway' | 'trail'; tx: number; tz: number; y: number; ty0: number; ty1: number; trackName: string }
function segHit(a: V2, b: V2, c: { x: number; z: number }, d: { x: number; z: number }): { t: number; u: number } | null {
  const rx = b[0] - a[0], rz = b[1] - a[1], sx = d.x - c.x, sz = d.z - c.z;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c.x - a[0]) * sz - (c.z - a[1]) * sx) / den, u = ((c.x - a[0]) * rz - (c.z - a[1]) * rx) / den;
  return t >= 0 && t < 1 && u >= 0 && u < 1 ? { t, u } : null;
}
const crossings: Cross[] = [];
raws.forEach((r, ri) => {
  for (let i = 0; i < r.xz.length - 1; i++) {
    const a = r.xz[i], b = r.xz[i + 1];
    // paved highway (3 m samples, only the island part)
    for (let k = 0; k < samples.length - 1; k++) {
      const p = samples[k], q = samples[k + 1];
      if (Math.abs(p.x - a[0]) > 12 || Math.abs(p.z - a[1]) > 12) continue;
      const h = segHit(a, b, p, q);
      if (h) crossings.push({ ri, i, t: h.t, x: lerp(a[0], b[0], h.t), z: lerp(a[1], b[1], h.t), kind: 'highway', tx: lerp(p.tx, q.tx, h.u), tz: lerp(p.tz, q.tz, h.u), y: lerp(p.y, q.y, h.u), ty0: p.y, ty1: q.y, trackName: 'FOREST HIGHWAY' });
    }
    for (const tr of DIRT_TRACKS) {
      for (let k = 0; k < tr.pts.length - 1; k++) {
        const p = tr.pts[k], q = tr.pts[k + 1];
        if (Math.abs(p.x - a[0]) > 12 || Math.abs(p.z - a[1]) > 12) continue;
        const h = segHit(a, b, p, q);
        if (h) crossings.push({ ri, i, t: h.t, x: lerp(a[0], b[0], h.t), z: lerp(a[1], b[1], h.t), kind: 'trail', tx: lerp(p.tx, q.tx, h.u), tz: lerp(p.tz, q.tz, h.u), y: lerp(p.y, q.y, h.u), ty0: p.y, ty1: q.y, trackName: tr.name });
      }
    }
  }
});
// de-duplicate (a crossing found on two neighbouring segments / link trails sharing a road)
const xs: Cross[] = [];
for (const c of crossings) if (!xs.some((o) => o.ri === c.ri && Math.hypot(o.x - c.x, o.z - c.z) < 30)) xs.push(c);
xs.sort((a, b) => a.ri - b.ri || a.i - b.i);

/* ------------------------------------------------------------------ water levels (monotone down to the sea) */
export const RIVERS: River[] = raws.map((r, ri) => {
  const xz = r.xz, n = xz.length;
  const pts: RPt[] = [];
  let len = 0;
  for (let i = 0; i < n; i++) {
    const a = xz[Math.max(0, i - 1)], b = xz[Math.min(n - 1, i + 1)];
    let tx = b[0] - a[0], tz = b[1] - a[1]; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    if (i) len += Math.hypot(xz[i][0] - xz[i - 1][0], xz[i][1] - xz[i - 1][1]);
    pts.push({ x: xz[i][0], z: xz[i][1], y: 0, nx: -tz, nz: tx, tx, tz, s: len, hw: 0, slope: 0 });
  }
  const T = r.def.hw;
  for (const p of pts) p.hw = T * (0.5 + 0.5 * ss(0, 70, p.s)) * (1 + 0.28 * ss(len - 140, len, p.s));
  // 1) surface height = lowest nearby ground (centre + both banks)
  const wy0 = pts.map((p) => {
    const e = p.hw + 3;
    return Math.min(terrainH(p.x, p.z), terrainH(p.x + p.nx * e, p.z + p.nz * e), terrainH(p.x - p.nx * e, p.z - p.nz * e)) - 0.3;
  });
  // 2) bridge clearance: the stream sits ~1.7 m under every deck (rising gently upstream of it)
  const caps = pts.map(() => 1e9);
  for (const c of xs) {
    if (c.ri !== ri) continue;
    const ic = c.i + c.t;
    pts.forEach((_p, k) => { const d = k - ic; caps[k] = Math.min(caps[k], d >= 0 ? c.y - 1.7 : c.y - 1.7 + 0.15 * -d); });
  }
  const mono = (a: number[]) => { const o = a.slice(); for (let i = 1; i < o.length; i++) o[i] = Math.min(o[i], o[i - 1] - 0.012); return o; };
  let wy = mono(wy0.map((v, i) => Math.min(v, caps[i])));
  for (let pass = 0; pass < 2; pass++) {
    const nx = wy.slice(), R = 5;
    for (let i = 0; i < wy.length; i++) { let sum = 0, c = 0; for (let k = -R; k <= R; k++) { const j = i + k; if (j >= 0 && j < wy.length) { sum += wy[j]; c++; } } nx[i] = sum / c; }
    wy = mono(nx.map((v, i) => Math.min(v, caps[i])));
  }
  pts.forEach((p, i) => { p.y = Math.max(wy[i], -0.3); });
  for (let i = 0; i < n - 1; i++) pts[i].slope = Math.max(0, (pts[i].y - pts[Math.min(n - 1, i + 4)].y) / 12);
  if (n > 1) pts[n - 1].slope = pts[n - 2].slope;
  return { id: r.def.id, name: r.def.name, hw: T, pts, len };
});

/* ------------------------------------------------------------------ bridges */
const trailHW = 4.4, hwyDeckHW = HW.hwRail + 0.9;
export const BRIDGES: Bridge[] = xs.map((c, k) => {
  const river = RIVERS[c.ri], p = river.pts[c.i], q = river.pts[Math.min(river.pts.length - 1, c.i + 1)];
  const rtx = lerp(p.tx, q.tx, c.t), rtz = lerp(p.tz, q.tz, c.t), rl = Math.hypot(rtx, rtz) || 1;
  const hwR = lerp(p.hw, q.hw, c.t), wy = lerp(p.y, q.y, c.t);
  const sinA = Math.max(0.45, Math.abs((c.tx * rtz - c.tz * rtx) / rl));
  const Lh = Math.min(24, Math.max(9.5, (hwR + BANK * 0.55 + 1.2) / sinA));
  const ramp = 4.2;
  // deck surface follows the road grade between the two ends
  const grade = (c.ty1 - c.ty0) / 3;
  const yA = c.y - grade * Lh, yB = c.y + grade * Lh;
  const hwD = c.kind === 'highway' ? hwyDeckHW : trailHW;
  const lift = c.kind === 'highway' ? 0.11 : 0.13; // planks sit just above the asphalt lane markings / the dirt ribbon
  return {
    id: k + 1, name: c.kind === 'highway' ? `${river.name} HIGHWAY BRIDGE` : `${river.name} TRAIL BRIDGE`, river: river.name, kind: c.kind,
    x: c.x, z: c.z, tx: c.tx, tz: c.tz, nx: -c.tz, nz: c.tx, Lh, ramp, hw: hwD,
    yA: yA + lift, yB: yB + lift,
    // the ramps run down to the road / trail bench exactly (measured on the un-carved ground)
    gA: c.kind === 'highway' ? yA + 0.02 : terrainH(c.x - c.tx * (Lh + ramp), c.z - c.tz * (Lh + ramp)),
    gB: c.kind === 'highway' ? yB + 0.02 : terrainH(c.x + c.tx * (Lh + ramp), c.z + c.tz * (Lh + ramp)),
    wy, angle: sinA,
  };
});

/** deck surface height at bridge-frame coordinates (u along the road, v across); null off the deck + ramps */
function deckAt(b: Bridge, u: number, v: number): number | null {
  const au = Math.abs(u);
  if (au > b.Lh + b.ramp || Math.abs(v) > b.hw) return null;
  const yu = lerp(b.yA, b.yB, (u + b.Lh) / (2 * b.Lh));
  if (au <= b.Lh) return yu;
  const e = ss(0, 1, (au - b.Lh) / b.ramp);
  return lerp(yu, u < 0 ? b.gA : b.gB, e);
}
export function bridgeH(x: number, z: number): number | null {
  for (const b of BRIDGES) {
    const dx = x - b.x, dz = z - b.z;
    if (dx * dx + dz * dz > (b.Lh + b.ramp + b.hw + 2) ** 2) continue;
    const h = deckAt(b, dx * b.tx + dz * b.tz, dx * b.nx + dz * b.nz);
    if (h !== null) return h;
  }
  return null;
}
/** exact deck height for the geometry builder (u beyond the ramps is clamped) */
export const deckHeight = (b: Bridge, u: number) => deckAt(b, u, 0) ?? (u < 0 ? b.gA : b.gB);
/** on a timber deck (not loose ground) */
export const onBridge = (x: number, z: number) => {
  for (const b of BRIDGES) {
    const dx = x - b.x, dz = z - b.z;
    if (Math.abs(dx * b.tx + dz * b.tz) < b.Lh + b.ramp && Math.abs(dx * b.nx + dz * b.nz) < b.hw) return true;
  }
  return false;
};

/* ------------------------------------------------------------------ spatial hash + queries */
const CELL = 32;
const ckey = (cx: number, cz: number) => (cx + 4096) * 8192 + (cz + 4096);
interface RSeg { r: number; i: number }
const grid = new Map<number, RSeg[]>();
RIVERS.forEach((rv, r) => {
  for (let i = 0; i < rv.pts.length - 1; i++) {
    const a = rv.pts[i];
    const k = ckey(Math.floor(a.x / CELL), Math.floor(a.z / CELL));
    let arr = grid.get(k); if (!arr) grid.set(k, (arr = [])); arr.push({ r, i });
  }
});
export interface RQ { d: number; hw: number; wy: number; r: number; s: number; slope: number; lat: number }
const Q: RQ = { d: 0, hw: 0, wy: 0, r: 0, s: 0, slope: 0, lat: 0 };
/** nearest river centre-line within ~45 m (shared result object) or null */
export function riverQuery(x: number, z: number): RQ | null {
  if (x > ISLAND.xE + 40 || x < ISLAND.xW - 60) return null;
  const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
  let best = 1e18, br = -1, bi = 0, bt = 0;
  for (let a = -1; a <= 1; a++)
    for (let b = -1; b <= 1; b++) {
      const arr = grid.get(ckey(cx + a, cz + b));
      if (!arr) continue;
      for (const s of arr) {
        const p = RIVERS[s.r].pts[s.i], q = RIVERS[s.r].pts[s.i + 1];
        const vx = q.x - p.x, vz = q.z - p.z;
        let t = ((x - p.x) * vx + (z - p.z) * vz) / (vx * vx + vz * vz);
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const dx = x - (p.x + vx * t), dz = z - (p.z + vz * t), d2 = dx * dx + dz * dz;
        if (d2 < best) { best = d2; br = s.r; bi = s.i; bt = t; }
      }
    }
  if (br < 0) return null;
  const rv = RIVERS[br], p = rv.pts[bi], q = rv.pts[bi + 1];
  Q.d = Math.sqrt(best); Q.r = br; Q.hw = lerp(p.hw, q.hw, bt); Q.wy = lerp(p.y, q.y, bt); Q.s = lerp(p.s, q.s, bt); Q.slope = lerp(p.slope, q.slope, bt);
  Q.lat = (x - lerp(p.x, q.x, bt)) * lerp(p.nx, q.nx, bt) + (z - lerp(p.z, q.z, bt)) * lerp(p.nz, q.nz, bt);
  return Q;
}

/** bed profile: height of the carved channel at distance d from the centre line */
function target(q: RQ, d: number, x: number, z: number): number {
  const wob = 0.8 + 0.5 * vnoise(x / 9 + 4, z / 9 - 2); // pools and riffles
  if (d <= q.hw) { const u = d / q.hw; return q.wy - 0.06 - DEPTH * wob * (1 - u * u); }
  return q.wy - 0.06 + SLOPE * (d - q.hw);
}
function carve(x: number, z: number, h: number): number {
  if (x > ISLAND.xE + 30) return h;
  const q = riverQuery(x, z);
  if (!q || q.d > q.hw + BANK + 8) return h;
  return smin(h, target(q, q.d, x, z), 0.9);
}
const prevCarve = hooks.carve;
hooks.carve = prevCarve ? (x, z, h) => carve(x, z, prevCarve(x, z, h)) : carve;
hooks.ground = bridgeH;

/* ------------------------------------------------------------------ public queries */
/** water surface height if (x, z) lies inside a stream (within the banks), else NaN */
export function waterSurfaceY(x: number, z: number): number {
  const q = riverQuery(x, z);
  return q && q.d < q.hw ? q.wy : NaN;
}
/** distance (m) from the waterline of the nearest stream (negative = in the water), 1e9 when far */
export function riverEdgeDist(x: number, z: number): number {
  const q = riverQuery(x, z);
  return q ? q.d - q.hw : 1e9;
}
/** keep trees (and grass) out of the water and off the steep banks */
export function riverBlocked(x: number, z: number, canopy: number): boolean {
  const q = riverQuery(x, z);
  if (q && q.d < q.hw + 1.8 + canopy * 0.2) return true;
  for (const b of BRIDGES) { const dx = x - b.x, dz = z - b.z; if (dx * dx + dz * dz < (b.Lh + b.ramp + 4 + canopy * 0.3) ** 2 && Math.abs(dx * b.nx + dz * b.nz) < b.hw + 2.2 + canopy * 0.3) return true; }
  return false;
}

/* ------------------------------------------------------------------ colliders: bridge railings (segments) */
export interface Seg { x0: number; z0: number; x1: number; z1: number; r: number }
export function bridgeRailSegs(): Seg[] {
  const out: Seg[] = [];
  for (const b of BRIDGES) for (const side of [-1, 1]) {
    const v = side * (b.hw - 0.14);
    out.push({
      x0: b.x - b.tx * b.Lh + b.nx * v, z0: b.z - b.tz * b.Lh + b.nz * v,
      x1: b.x + b.tx * b.Lh + b.nx * v, z1: b.z + b.tz * b.Lh + b.nz * v, r: 0.2,
    });
  }
  return out;
}

/* ------------------------------------------------------------------ map data (minimap + full map) */
export const RIVER_MAP = {
  rivers: RIVERS.map((r) => ({ id: r.id, name: r.name, hw: r.hw, path: r.pts.filter((_, i) => i % 2 === 0 || i === r.pts.length - 1).map((p) => [p.x, p.z] as [number, number]) })),
  bridges: BRIDGES.map((b) => ({ id: b.id, name: b.name, x: b.x, z: b.z, tx: b.tx, tz: b.tz, len: 2 * (b.Lh + b.ramp), hw: b.hw, kind: b.kind })),
};
