/**
 * NATURE EXPANSION · PART 1 — pure maths (no three.js): the CONNECTOR HIGHWAY, the SUSPENSION BRIDGE over the western ocean and the
 * PINE FOREST HIGHWAY on the far-side landmass. World axes: +x = East, -z = North (the ocean is to the WEST, x < 0).
 *
 *   city (2nd ST avenue, z = -200) -> connector on the beach -> approach causeway / viaduct -> suspension bridge -> abutment -> forest highway
 */
import { sandH } from './config';
import { vnoise, fbm, ridged } from './noise';

export const CONN_Z = -200; // the connector leaves the city along the 2nd street avenue (z = -200)
export const DECK = 17; // asphalt height of the level bridge deck
export const BR = {
  x0: -405, // the connector's first metre (inside the city, over the avenue junction)
  rampIn: 12, // the pavement rises the 13 cm kerb height between x0 and x0 - rampIn
  groundEnd: -470, // flat causeway on the sand ends here, the approach ramp starts
  rampEnd: -800, // the approach reaches deck height; side span A starts (cable anchorage)
  towerA: -900, towerB: -1300, // twin suspension towers
  end: -1405, // bridge / abutment end = start of the forest highway (s = 0)
  solidEnd: -598, // the approach is a solid, sloped causeway until the waterline, then an open viaduct on columns
  hwRoad: 10.0, // paved half-width (2 lanes each way + shoulders) = face of the concrete barriers
  hwSlab: 13.6, // deck slab / girder half-width (outer 2.9 m is a maintenance walkway behind the barrier)
  cableZ: 13.2, // lateral offset of the cable planes / tower legs
  towerTop: DECK + 80, // tower-top height (world y)
};
const KERB = 0.135; // the connector sits one city-kerb above the sand
const ss = (a: number, b: number, v: number) => { const u = Math.min(1, Math.max(0, (v - a) / (b - a))); return u * u * (3 - 2 * u); };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** asphalt height of the connector / approach / bridge at world x (flat across the width) */
export function deckY(x: number): number {
  if (x >= BR.x0) return 0;
  if (x > BR.x0 - BR.rampIn) return KERB * ss(0, 1, (BR.x0 - x) / BR.rampIn);
  if (x > BR.groundEnd) return KERB;
  if (x > BR.rampEnd) return KERB + (DECK - KERB) * ss(0, 1, (BR.groundEnd - x) / (BR.groundEnd - BR.rampEnd));
  return DECK;
}

export const GANTRY = { x: -445, postZ: 11.6, h: 8.2 };

/* ================================================================== forest highway centre-line */
export const HW = {
  s0: -42, // samples start on the bridge so the terrain is levelled right up to the abutment
  L: 1380, // highway length (s = 0 at the bridge end)
  step: 3,
  taper: 130, // lane drop: 4 lanes -> 2 lanes
  hwRoad: 5.2, // paved half-width (2 x 3.6 m lanes + 1.2 m shoulders)
  hwRail: 6.85, // face of the W-beam guardrail = edge of the drivable corridor
  lane: 3.95, // outer edge-line lateral offset
  shoulder: 7.5, // gravel verge half-width
  bulbR: 17, // end-of-road turnaround
};

/** heading of the highway (0 = due west; > 0 swings to the north) as a function of s */
function heading(s: number): number {
  const seg = (a: number, b: number, v0: number, v1: number) => lerp(v0, v1, ss(a, b, s));
  if (s < 140) return 0;
  if (s < 470) return seg(140, 360, 0, 0.72);
  if (s < 830) return seg(470, 810, 0.72, -0.7);
  if (s < 1140) return seg(850, 1120, -0.7, 0.46);
  return seg(1160, 1340, 0.46, 0.0);
}

/* ---- deterministic value noise + FBM (terrain relief) lives in noise.ts */
export { vnoise };

/* ---- the island: x -1350 .. -2860, z -1010 .. 720, wavy coastline on every side */
export const ISLAND = { xE: -1350, xW: -2860, zN: -1010, zS: 720 };
const WATER_LEVEL = -0.5;
/** inland distance (m) from the nearest coastline; < 0 = open sea */
function inland(x: number, z: number): number {
  const wob = (a: number, k: number) => 24 * Math.sin(a / 83 + k) + 13 * Math.sin(a / 29 + k * 2.1) + 7 * Math.sin(a / 13 + k * 3.7);
  return Math.min(
    ISLAND.xE + wob(z, 1) - x,
    x - (ISLAND.xW + wob(z, 2)),
    z - (ISLAND.zN + wob(x, 3)),
    ISLAND.zS + wob(x, 4) - z,
  );
}
/** natural (un-levelled) terrain height: domain-warped multi-octave FBM rolling valleys + ridged-multifractal crests */
function baseH(x: number, z: number): number {
  const u = inland(x, z);
  if (u <= 0) return -4.6;
  // domain warp: bends the contours into organic, erosion-like shapes
  const wx = x + 80 * (fbm(x / 190 + 3.1, z / 190 - 7.7, 3) - 0.5);
  const wz = z + 80 * (fbm(x / 190 - 5.5, z / 190 + 1.3, 3) - 0.5);
  const roll = fbm(wx / 260, wz / 260, 6);               // rolling forest valleys (down to ~8 m wavelengths)
  const crest = ridged(wx / 340 + 8, wz / 340 - 2, 5);   // ridge lines
  const inl = ss(60, 700, u);
  let n = 0.66 * roll + 0.34 * Math.min(1, crest * 1.45);
  n = Math.min(1, Math.max(0, 0.5 + (n - 0.5) * 1.55));
  const detail = (fbm(x / 34 + 40, z / 34 - 12, 3) - 0.5) * 4.2 * ss(25, 120, u); // fine hummocks and gullies
  const hill = 7 + 27 * Math.pow(n, 1.35) + 12 * inl + 9 * crest * crest * inl + detail;
  return -4.6 + (hill + 4.6) * Math.pow(ss(0, 70, u), 1.25);
}
export { baseH as naturalH };
export const isLand = (x: number, z: number) => baseH(x, z) > WATER_LEVEL + 1.1;
/** TRUE FREE ROAM: the only collision on the island is the outer ocean drop-off (signed distance, negative = drivable land) */
export const COAST_INSET = 22;
export function islandSd(x: number, z: number): number { return COAST_INSET - inland(x, z); }

/* ---- centre-line samples */
export interface RoutePt { x: number; z: number; y: number; s: number; nx: number; nz: number; tx: number; tz: number; hw: number; hwP: number; kappa: number }
export const samples: RoutePt[] = (() => {
  const out: RoutePt[] = [];
  // 1) positions (s = 0 lands exactly on the bridge end because the first 140 m of the road are dead straight)
  let x = BR.end - HW.s0, z = CONN_Z;
  const n = Math.round((HW.L - HW.s0) / HW.step);
  for (let i = 0; i <= n; i++) {
    const s = HW.s0 + i * HW.step;
    if (i > 0) {
      const f = heading(s - HW.step / 2);
      x += -Math.cos(f) * HW.step; z += -Math.sin(f) * HW.step;
    }
    out.push({ x, z, y: 0, s, nx: 0, nz: 0, tx: 0, tz: 0, hw: 0, hwP: 0, kappa: 0 });
  }
  // 2) frame + widths
  for (let i = 0; i < out.length; i++) {
    const a = out[Math.max(0, i - 1)], b = out[Math.min(out.length - 1, i + 1)];
    let tx = b.x - a.x, tz = b.z - a.z; // forward = direction of increasing s
    const l = Math.hypot(tx, tz); tx /= l; tz /= l;
    const p = out[i];
    p.tx = tx; p.tz = tz;
    p.nx = -tz; p.nz = tx; // left-hand normal (looking along +s)
    const w = ss(0, HW.taper, p.s);
    p.hw = lerp(BR.hwRoad, HW.hwRail, w);
    p.hwP = lerp(BR.hwRoad, HW.hwRoad, w);
    p.kappa = p.s < 0 ? 0 : (heading(p.s + 1) - heading(p.s - 1)) / 2; // d(heading)/ds
  }
  // 3) road elevation: bridge deck level -> the natural land, smoothed so the grade stays gentle
  const raw = out.map((p) => (p.s <= 0 ? DECK : lerp(DECK, baseH(p.x, p.z), ss(60, 420, p.s))));
  let cur = raw;
  for (let pass = 0; pass < 3; pass++) {
    const nxt = cur.slice(), R = 20;
    for (let i = 0; i < cur.length; i++) {
      if (out[i].s <= 0) { nxt[i] = DECK; continue; }
      let sum = 0, c = 0;
      for (let k = -R; k <= R; k++) { const j = i + k; if (j >= 0 && j < cur.length) { sum += cur[j]; c++; } }
      nxt[i] = sum / c;
    }
    cur = nxt;
  }
  for (let i = 0; i < out.length; i++) out[i].y = cur[i];
  return out;
})();

export const END = samples[samples.length - 1];
/** the circular turnaround at the end of the road */
export const BULB = { x: END.x + END.tx * (HW.bulbR + 1), z: END.z + END.tz * (HW.bulbR + 1), y: END.y, r: HW.bulbR };

/* ---- spatial hash for nearest-sample queries */
const CELL = 48;
const grid = new Map<number, number[]>();
const key = (cx: number, cz: number) => (cx + 2048) * 4096 + (cz + 2048);
samples.forEach((p, i) => {
  const k = key(Math.floor(p.x / CELL), Math.floor(p.z / CELL));
  let a = grid.get(k);
  if (!a) grid.set(k, (a = []));
  a.push(i);
});

export interface RouteQ { d: number; lat: number; i: number; t: number; y: number; hw: number; hwP: number; s: number }
const Q: RouteQ = { d: 0, lat: 0, i: 0, t: 0, y: 0, hw: 0, hwP: 0, s: 0 };
/** nearest point on the highway centre-line (shared result object, valid until the next call) or null if farther than ~48 m */
export function queryRoute(x: number, z: number): RouteQ | null {
  const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
  let best = 1e18, bi = -1, bt = 0;
  for (let a = -1; a <= 1; a++)
    for (let b = -1; b <= 1; b++) {
      const arr = grid.get(key(cx + a, cz + b));
      if (!arr) continue;
      for (const i of arr) {
        for (let seg = i - 1; seg <= i; seg++) {
          if (seg < 0 || seg >= samples.length - 1) continue;
          const p = samples[seg], q = samples[seg + 1];
          const vx = q.x - p.x, vz = q.z - p.z;
          let t = ((x - p.x) * vx + (z - p.z) * vz) / (vx * vx + vz * vz);
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const dx = x - (p.x + vx * t), dz = z - (p.z + vz * t);
          const d2 = dx * dx + dz * dz;
          if (d2 < best) { best = d2; bi = seg; bt = t; }
        }
      }
    }
  if (bi < 0) return null;
  const p = samples[bi], q = samples[bi + 1];
  Q.i = bi; Q.t = bt; Q.d = Math.sqrt(best);
  Q.y = lerp(p.y, q.y, bt); Q.hw = lerp(p.hw, q.hw, bt); Q.hwP = lerp(p.hwP, q.hwP, bt); Q.s = lerp(p.s, q.s, bt);
  const px = p.x + (q.x - p.x) * bt, pz = p.z + (q.z - p.z) * bt;
  Q.lat = (x - px) * lerp(p.nx, q.nx, bt) + (z - pz) * lerp(p.nz, q.nz, bt);
  return Q;
}

/** distance (m) from the road centre-line for points far from it (coarse polyline, ~30 m resolution) */
const coarse = samples.filter((_, i) => i % 10 === 0 || i === samples.length - 1);
export function farDist(x: number, z: number): number {
  let best = 1e18;
  for (let i = 0; i < coarse.length - 1; i++) {
    const p = coarse[i], q = coarse[i + 1], vx = q.x - p.x, vz = q.z - p.z;
    let t = ((x - p.x) * vx + (z - p.z) * vz) / (vx * vx + vz * vz);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = x - (p.x + vx * t), dz = z - (p.z + vz * t);
    const d2 = dx * dx + dz * dz;
    if (d2 < best) best = d2;
  }
  return Math.sqrt(best);
}

/** extension points registered by offroad.ts (dirt trails, mountain + switchback road): keeps route.ts free of import cycles */
export const hooks: {
  carve: ((x: number, z: number, h: number) => number) | null; sd: ((x: number, z: number) => number) | null;
  /** wooden river bridges: deck height under (x, z) or null */
  ground: ((x: number, z: number) => number | null) | null;
} = { carve: null, sd: null, ground: null };

/** terrain height: natural hills, levelled and blended into the road corridor, then the off-road / mountain layer */
export function terrainH(x: number, z: number): number {
  const h = terrainBase(x, z);
  return hooks.carve ? hooks.carve(x, z, h) : h;
}
/** terrain height before the dirt trails / mountain were added */
export function terrainBase(x: number, z: number): number {
  const b = baseH(x, z);
  const q = queryRoute(x, z);
  if (q) {
    const flat = q.hw + 2.2; // shoulders + guardrail verge
    if (q.d < flat + 46) return lerp(q.y - 0.32, b, ss(flat + 3, flat + 46, q.d));
  }
  const bd = Math.hypot(x - BULB.x, z - BULB.z);
  if (bd < BULB.r + 48) return lerp(BULB.y - 0.32, b, ss(BULB.r + 3, BULB.r + 48, bd));
  return b;
}

/* ================================================================== drivable ground height + collision corridor */
/** height of the connector / bridge / forest highway under (x, z), or null if the point is not on any of them */
export function routeGroundH(x: number, z: number): number | null {
  // connector + approach + bridge (straight along z = CONN_Z)
  if (x < BR.x0 && x > BR.end) {
    const dz = Math.abs(z - CONN_Z);
    if (dz <= BR.hwRoad + 0.7) {
      const h = deckY(x);
      if (dz <= BR.hwRoad) return h;
      if (x > BR.groundEnd) return lerp(h, 0, ss(0, 0.7, dz - BR.hwRoad)); // kerb bevel on the sand
      return h;
    }
  }
  if (x < ISLAND.xE + 120) {
    const bh = hooks.ground ? hooks.ground(x, z) : null; // timber bridges over the river streams
    if (bh !== null) return bh;
    const q = queryRoute(x, z);
    if (q && q.d <= q.hw + 0.9) return q.y;
    if (q && q.d <= q.hw + 3.2 && x < ISLAND.xE + 20) return lerp(q.y, terrainH(x, z), ss(q.hw + 0.9, q.hw + 3.2, q.d)); // smooth step down through a guardrail gap
    if (Math.hypot(x - BULB.x, z - BULB.z) <= BULB.r + 0.5) return BULB.y;
    if (x < ISLAND.xE + 20) return Math.max(terrainH(x, z), sandH(x));
  }
  return null;
}

const sdBox = (px: number, pz: number, cx: number, cz: number, hx: number, hz: number) => {
  const dx = Math.abs(px - cx) - hx, dz = Math.abs(pz - cz) - hz;
  return Math.hypot(Math.max(dx, 0), Math.max(dz, 0)) + Math.min(Math.max(dx, dz), 0);
};
/** signed distance to the free (drivable) region of the bridge / highway: negative inside. Used as one more `max(-sd)` term of the world-edge obstacle */
export function routeSdFree(x: number, z: number): number {
  let sd = 1e9;
  // the suspension bridge deck (concrete barriers either side = the ocean drop-off) stays a corridor
  if (x < BR.x0 + 2 && x > BR.end - 2) sd = sdBox(x, z, (BR.x0 + BR.end) / 2, CONN_Z, (BR.x0 - BR.end) / 2 + 2, BR.hwRoad);
  // the island is OPEN WORLD: forest floor, meadows, river banks, mountain slopes - only the coast is a wall
  if (x < ISLAND.xE + 60) sd = Math.min(sd, islandSd(x, z));
  return sd;
}

/* ---- colliders (same shape as city.ts `Obstacle`) */
export interface RouteObstacle { minx: number; maxx: number; minz: number; maxz: number; sd: (x: number, z: number) => number }
export function routeObstacles(): RouteObstacle[] {
  const out: RouteObstacle[] = [];
  // the solid causeway: concrete walls just outside the barriers from the first rise down to the waterline (nothing may drive / walk under the deck)
  const x1 = BR.groundEnd + 4, x2 = BR.solidEnd - 4, cx = (x1 + x2) / 2, hx = (x1 - x2) / 2;
  for (const side of [-1, 1]) {
    const cz = CONN_Z + side * (BR.hwRoad + 6);
    out.push({ minx: cx - hx, maxx: cx + hx, minz: cz - 6, maxz: cz + 6, sd: (px, pz) => sdBox(px, pz, cx, cz, hx, 6) });
  }
  // gantry posts over the connector
  for (const side of [-1, 1]) {
    const gx = GANTRY.x, gz = CONN_Z + side * GANTRY.postZ;
    out.push({ minx: gx - 1, maxx: gx + 1, minz: gz - 1, maxz: gz + 1, sd: (px, pz) => Math.hypot(px - gx, pz - gz) - 0.55 });
  }
  return out;
}

/* ================================================================== map data (minimaps / full map) */
const pinS = Math.round((520 - HW.s0) / HW.step);
export const NATURE_MAP = {
  bridge: { z: CONN_Z, x0: BR.x0, x1: BR.end, towers: [BR.towerA, BR.towerB], hw: BR.hwRoad, rampStart: BR.groundEnd, rampEnd: BR.rampEnd },
  island: { x0: ISLAND.xW - 60, x1: ISLAND.xE + 60, z0: ISLAND.zN - 60, z1: ISLAND.zS + 60 },
  pins: {
    bridge: { x: (BR.towerA + BR.towerB) / 2, z: CONN_Z, name: 'SUSPENSION BRIDGE' },
    forest: { x: samples[pinS].x, z: samples[pinS].z, name: 'PINE FOREST HIGHWAY' },
  },
  path: samples.filter((_, i) => i % 3 === 0).map((p) => [p.x, p.z] as [number, number]),
  bulb: { x: BULB.x, z: BULB.z, r: BULB.r },
};
export type NatureMapData = typeof NATURE_MAP;
