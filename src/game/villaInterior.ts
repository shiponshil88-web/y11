import * as THREE from 'three';
import type { VillaDef } from './config';
import { Bucket } from './bucket';
import type { VillaMats } from './villaMats';

/**
 * WALKABLE LUXURY MANSIONS: layout constants, level-aware floor / ceiling queries, the hollow villa shell (open glass entrance, sliding
 * rear door to the pool, floating-tread staircase, master-suite storey, balcony, emissive LED coves) and the lazily-built furniture
 * (L-sofa in a sunken pit, kitchen, wardrobe, statement king bed). Zero PointLights: emissive strips + the hemisphere light only.
 */
export const FG = 0.28; // ground-floor finished level (travertine)
export const FU = 3.98; // upper-floor finished level
const PIT_Y = 0.07; // sunken lounge floor
const CEIL_G = 3.7, CEIL_U = 7.0;
export const STAIR = { u0: -1.2, u1: 0.6, vTop: 28.4, vBot: 34.0, steps: 20 };
const RISE = (FU - FG) / STAIR.steps, TREAD = (STAIR.vBot - STAIR.vTop) / STAIR.steps;
const IV0 = 27.2, IV1 = 52.0; // ground interior depth (inner faces)

export interface Layout {
  grand: boolean; mirror: 1 | -1; gU: number; uU0: number; uU1: number; W: number; wb: number;
  pit: { u0: number; u1: number; v0: number; v1: number };
  door: [number, number]; // balcony door, in upper-floor w coords
  U: (w: number) => number;
}
export function houseLayout(d: VillaDef): Layout {
  const grand = d.grand, mirror: 1 | -1 = d.id % 2 === 0 && !grand ? -1 : 1;
  const gU = grand ? 34 : 21;
  const uU0 = mirror > 0 ? (grand ? -8 : -4) : (grand ? -42 : -30), uU1 = mirror > 0 ? (grand ? 42 : 30) : (grand ? 8 : 4);
  const W = uU1 - uU0, wb = (W - 0.4) / 2;
  return {
    grand, mirror, gU, uU0, uU1, W, wb,
    pit: { u0: gU - 11.5, u1: gU - 2, v0: 35, v1: 48 },
    door: [wb - 3, wb + 3],
    U: (w) => (mirror > 0 ? uU0 + w : uU1 - w),
  };
}

const inR = (u: number, v: number, u0: number, u1: number, v0: number, v1: number) => u > u0 && u < u1 && v > v0 && v < v1;
const inHole = (u: number, v: number) => inR(u, v, STAIR.u0, STAIR.u1, STAIR.vTop, STAIR.vBot);

/** walkable floor height under (u,v) for a walker whose feet are at y (null = not inside this villa) */
export function floorAt(L: Layout, u: number, v: number, y: number): number | null {
  let best = -1e9, any = false;
  const take = (h: number) => { if (h <= y + 0.45 && h > best) { best = h; any = true; } };
  if (inR(u, v, -L.gU, L.gU, IV0, IV1)) {
    const p = L.pit;
    take(inR(u, v, p.u0, p.u1, p.v0, p.v1) ? PIT_Y : FG);
  }
  if (inR(u, v, STAIR.u0, STAIR.u1, STAIR.vTop - 0.01, STAIR.vBot)) {
    const k = Math.max(0, Math.min(STAIR.steps, Math.ceil((STAIR.vBot - v) / TREAD)));
    take(FG + RISE * k);
  }
  if ((inR(u, v, -L.gU - 0.6, L.gU + 0.6, 26, 53) || inR(u, v, L.uU0, L.uU1, 22.6, 47)) && !inHole(u, v)) take(FU);
  return any ? best : null;
}
/** underside of whatever is above (u,v) at level y (1e9 = open sky) */
export function ceilAt(L: Layout, u: number, v: number, y: number): number {
  if (y < 2.6) {
    if (inR(u, v, -L.gU, L.gU, IV0, IV1)) return inHole(u, v) && inR(u, v, L.uU0, L.uU1, 22.6, 47) ? CEIL_U : CEIL_G;
    return 1e9;
  }
  return inR(u, v, L.uU0 + 0.2, L.uU1 - 0.2, 25, 46.8) ? CEIL_U : 1e9;
}

export interface HouseCtx {
  d: VillaDef; L: Layout;
  X: (u: number) => number; Z: (v: number) => number;
  lb: (b: Bucket, mat: THREE.Material, u0: number, u1: number, v0: number, v1: number, y0: number, y1: number) => void;
  solid: Bucket; emit: Bucket;
  M: Record<string, THREE.Material>;
  I: VillaMats;
  accent: THREE.Material;
  gO: (u0: number, u1: number, v0: number, v1: number) => void;
  uO: (u0: number, u1: number, v0: number, v1: number) => void;
}

/* ===================================================================================================== SHELL */
export function buildShell(c: HouseCtx) {
  const { lb, solid, emit, M, I, L, accent } = c;
  const { gU, uU0, uU1, mirror, U, W } = L;
  const P = L.pit;
  const wseg = (b: Bucket, mat: THREE.Material, w0: number, w1: number, v0: number, v1: number, y0: number, y1: number) => lb(b, mat, U(w0), U(w1), v0, v1, y0, y1);
  const slabHole = (mat: THREE.Material, u0: number, u1: number, v0: number, v1: number, y0: number, y1: number) => {
    const h = { u0: STAIR.u0, u1: STAIR.u1, v0: STAIR.vTop, v1: STAIR.vBot };
    lb(solid, mat, u0, u1, v0, h.v0, y0, y1); lb(solid, mat, u0, u1, h.v1, v1, y0, y1);
    lb(solid, mat, u0, h.u0, h.v0, h.v1, y0, y1); lb(solid, mat, h.u1, u1, h.v0, h.v1, y0, y1);
  };

  /* ---- ground floor base: stone plinth with the sunken conversation pit cut out */
  lb(solid, M.patio, -gU, P.u0, IV0, IV1, 0.02, FG - 0.005); lb(solid, M.patio, P.u1, gU, IV0, IV1, 0.02, FG - 0.005);
  lb(solid, M.patio, P.u0, P.u1, IV0, P.v0, 0.02, FG - 0.005); lb(solid, M.patio, P.u0, P.u1, P.v1, IV1, 0.02, FG - 0.005);
  lb(solid, M.padM, P.u0, P.u1, P.v0, P.v1, 0.02, PIT_Y - 0.005);

  /* ---- side walls (solid, TV wall right / kitchen wall left) */
  for (const sg of [-1, 1]) { lb(solid, M.concrete, sg * gU, sg * (gU + 0.3), 26.8, 52.3, 0.02, CEIL_G); c.gO(sg * gU, sg * (gU + 0.3), 26.8, 52.3); }

  /* ---- front facade: floor-to-ceiling tinted glass either side of a 2.4 m OPEN entrance (u 5.3..7.7) */
  lb(solid, accent, -gU, -gU + 3, 26.78, 27.4, 0.02, CEIL_G);
  for (const [a, b] of [[3.8, 5.3], [7.7, 9.2], [gU - 1, gU]] as [number, number][]) lb(solid, M.concrete, a, b, 26.8, 27.2, 0.02, CEIL_G);
  lb(solid, M.concrete, -gU + 3, gU - 1, 26.8, 27.2, 3.3, CEIL_G);
  for (const [a, b] of [[-gU + 3, 3.8], [9.2, gU - 1]] as [number, number][]) {
    lb(solid, M.concrete, a, b, 26.8, 27.2, 0.02, 0.3);
    lb(solid, M.glass, a, b, 26.95, 27.05, 0.3, 3.3);
    for (let u = a; u <= b + 0.1; u += 3.7) lb(solid, M.steel, u - 0.05, u + 0.05, 26.9, 27.1, 0.28, 3.32);
    lb(emit, I.amber, a, b, 26.86, 26.92, 3.26, 3.3); // lit window-frame head
    lb(emit, I.cool, a, b, 26.86, 26.92, 0.28, 0.31); // lit window-frame sill
  }
  lb(solid, M.steel, 5.22, 5.3, 26.85, 27.15, 0.28, 3.3); lb(solid, M.steel, 7.7, 7.78, 26.85, 27.15, 0.28, 3.3);
  lb(solid, M.glass, 7.8, 7.86, 27.2, 29.6, 0.3, 2.9); // glass door leaf swung open against the hall wall
  lb(emit, I.cool, 5.3, 5.34, 26.8, 26.84, 0.3, 3.3); lb(emit, I.cool, 7.66, 7.7, 26.8, 26.84, 0.3, 3.3); // door-frame LED
  c.gO(-gU, 5.3, 26.75, 27.4); c.gO(7.7, gU, 26.75, 27.25);

  /* ---- rear wall: sliding glass door (6.4 m open) straight out to the pool terrace */
  for (const [a, b] of [[-gU, -gU + 3], [gU - 3, gU]] as [number, number][]) lb(solid, M.concrete, a, b, 51.85, 52.3, 0.02, CEIL_G);
  lb(solid, M.concrete, -gU + 3, gU - 3, 51.85, 52.3, 3.3, CEIL_G);
  for (const [a, b] of [[-gU + 3, -3.2], [3.2, gU - 3]] as [number, number][]) {
    lb(solid, M.concrete, a, b, 51.85, 52.3, 0.02, 0.3);
    lb(solid, M.glass, a, b, 52.0, 52.14, 0.3, 3.3);
    for (let u = a; u <= b + 0.1; u += 4.7) lb(solid, M.steel, u - 0.05, u + 0.05, 51.96, 52.18, 0.28, 3.32);
  }
  lb(solid, M.steel, -3.28, -3.2, 51.9, 52.25, 0.28, 3.3); lb(solid, M.steel, 3.2, 3.28, 51.9, 52.25, 0.28, 3.3);
  lb(solid, M.glass, 3.28, 6.4, 52.2, 52.28, 0.3, 3.3); lb(solid, M.steel, 3.28, 6.4, 52.18, 52.3, 3.24, 3.3); // slid-open leaf
  c.gO(-gU, -3.2, 51.8, 52.3); c.gO(3.2, gU, 51.8, 52.3);

  /* ---- ceiling slabs (ground roof + master-suite storey + balcony) with the stairwell opening */
  slabHole(M.concrete, -gU - 0.6, gU + 0.6, 26, 53, CEIL_G, 3.95);
  slabHole(M.concrete, uU0, uU1, 22.6, 47, CEIL_G, 3.95);

  /* ---- staircase: floating oak treads cantilevered from a stone feature wall, LED under every nosing, glass balustrade */
  lb(solid, M.stone, STAIR.u0 - 0.3, STAIR.u0, STAIR.vTop, STAIR.vBot, 0.02, CEIL_G);
  for (let k = 1; k <= STAIR.steps; k++) {
    const top = FG + RISE * k, vb = STAIR.vBot - (k - 1) * TREAD, va = STAIR.vBot - k * TREAD;
    lb(solid, M.wood, STAIR.u0, STAIR.u1, va, vb, top - 0.07, top);
    lb(emit, I.amber, STAIR.u0, STAIR.u1, vb - 0.03, vb, top - 0.1, top - 0.07);
  }
  {
    const zA = c.Z(STAIR.vBot), zB = c.Z(STAIR.vTop), len = Math.hypot(zB - zA, FU - FG), phi = Math.atan2(FU - FG, Math.abs(zB - zA)), a = -Math.sign(zB - zA) * phi;
    const mk = (mat: THREE.Material, w: number, h: number, y: number, bk: Bucket) => {
      const g = new THREE.BoxGeometry(w, h, len); g.rotateX(a); g.translate(c.X(STAIR.u1 + 0.02), (FG + FU) / 2 + y, (zA + zB) / 2); bk.add(mat, g);
    };
    mk(M.glass, 0.04, 0.95, 0.6, solid); mk(M.steel, 0.07, 0.05, 1.1, solid); mk(I.cool, 0.03, 0.02, 1.13, emit);
  }
  c.gO(STAIR.u0 - 0.3, STAIR.u0, STAIR.vTop, STAIR.vBot); c.gO(STAIR.u1 - 0.05, STAIR.u1 + 0.05, STAIR.vTop, STAIR.vBot);
  c.uO(STAIR.u0 - 0.3, STAIR.u0, STAIR.vTop, STAIR.vBot); c.uO(STAIR.u1 - 0.05, STAIR.u1 + 0.05, STAIR.vTop, STAIR.vBot); c.uO(STAIR.u0, STAIR.u1, STAIR.vBot - 0.05, STAIR.vBot + 0.05);
  // stairwell balustrade on the upper floor
  lb(solid, M.glass, STAIR.u0 - 0.3, STAIR.u0 - 0.26, STAIR.vTop, STAIR.vBot, 3.95, 4.95); lb(solid, M.glass, STAIR.u1, STAIR.u1 + 0.04, STAIR.vTop, STAIR.vBot, 3.95, 4.95);
  lb(solid, M.glass, STAIR.u0, STAIR.u1, STAIR.vBot, STAIR.vBot + 0.04, 3.95, 4.95);
  lb(solid, M.steel, STAIR.u0 - 0.3, STAIR.u1 + 0.04, STAIR.vBot - 0.02, STAIR.vBot + 0.06, 4.95, 5.0);
  lb(emit, I.cool, STAIR.u0, STAIR.u1, STAIR.vBot - 0.1, STAIR.vBot - 0.05, 3.62, CEIL_G); // stairwell LED rim

  /* ---- master-suite storey (y 3.95 .. 7.0) */
  const door0 = U(L.door[0]), door1 = U(L.door[1]), g0 = Math.min(door0, door1), g1 = Math.max(door0, door1);
  const ua = mirror > 0 ? uU0 + 3.2 : uU0 + 1, ub = mirror > 0 ? uU1 - 1 : uU1 - 3.2;
  lb(solid, M.concrete, uU0, ua, 24.8, 25.1, 3.95, 7.0); lb(solid, M.concrete, ub, uU1, 24.8, 25.1, 3.95, 7.0);
  lb(solid, M.concrete, ua, g0, 24.8, 25.1, 3.95, 4.25); lb(solid, M.concrete, g1, ub, 24.8, 25.1, 3.95, 4.25);
  lb(solid, M.concrete, ua, ub, 24.8, 25.1, 6.45, 7.0);
  lb(solid, M.glass, ua, g0, 24.9, 25.0, 4.25, 6.45); lb(solid, M.glass, g1, ub, 24.9, 25.0, 4.25, 6.45);
  for (let u = ua; u <= ub + 0.1; u += 3.9) if (u < g0 - 0.1 || u > g1 + 0.1) lb(solid, M.steel, u - 0.05, u + 0.05, 24.78, 25.02, 4.2, 6.5);
  lb(solid, M.steel, g0 - 0.05, g0 + 0.05, 24.8, 25.1, 3.95, 6.5); lb(solid, M.steel, g1 - 0.05, g1 + 0.05, 24.8, 25.1, 3.95, 6.5);
  lb(solid, M.glass, g1 + 0.1, g1 + 3.1, 24.7, 24.78, 3.98, 6.4); // balcony slider, slid open
  lb(emit, I.cool, ua, g0, 24.74, 24.8, 4.25, 4.29); lb(emit, I.cool, g1, ub, 24.74, 24.8, 4.25, 4.29); // lit sill frame
  c.uO(uU0, g0, 24.75, 25.15); c.uO(g1, uU1, 24.75, 25.15);
  // rear wall with ribbon windows (not behind the walk-in closet)
  wseg(solid, M.concrete, 0, W, 46.7, 47.0, 3.95, 4.3); wseg(solid, M.concrete, 0, W, 46.7, 47.0, 6.5, 7.0);
  {
    let prev = 0;
    for (let w = 2; w + 3.5 <= W - 7; w += 5) {
      wseg(solid, M.concrete, prev, w, 46.7, 47.0, 4.3, 6.5); wseg(solid, M.glass, w, w + 3.5, 46.82, 46.94, 4.3, 6.5);
      wseg(emit, I.amber, w, w + 3.5, 46.66, 46.7, 6.42, 6.46); prev = w + 3.5;
    }
    wseg(solid, M.concrete, prev, W, 46.7, 47.0, 4.3, 6.5);
  }
  c.uO(uU0, uU1, 46.65, 47.05);
  // end walls: stair side solid, cantilever end with a floor-to-ceiling panorama
  wseg(solid, M.concrete, 0, 0.3, 24.8, 47.0, 3.95, 7.0);
  wseg(solid, M.concrete, W - 0.3, W, 24.8, 28, 3.95, 7.0); wseg(solid, M.concrete, W - 0.3, W, 36, 47, 3.95, 7.0);
  wseg(solid, M.concrete, W - 0.3, W, 28, 36, 3.95, 4.3); wseg(solid, M.concrete, W - 0.3, W, 28, 36, 6.5, 7.0);
  wseg(solid, M.glass, W - 0.2, W - 0.08, 28, 36, 4.3, 6.5);
  c.uO(U(0) - 0.05 * mirror, U(0.3), 24.75, 47.05); c.uO(U(W - 0.3), U(W) + 0.05 * mirror, 24.75, 47.05);
  // balcony: glass balustrade overlooking the neighbourhood
  lb(solid, M.glass, uU0, uU1, 22.55, 22.6, 3.95, 5.05); lb(solid, M.steel, uU0, uU1, 22.5, 22.65, 5.05, 5.12);
  lb(solid, M.glass, uU0, uU0 + 0.05, 22.6, 24.8, 3.95, 5.05); lb(solid, M.glass, uU1 - 0.05, uU1, 22.6, 24.8, 3.95, 5.05);
  lb(emit, I.cool, uU0 + 0.2, uU1 - 0.2, 22.7, 22.82, 3.62, CEIL_G); // balcony underside LED
  c.uO(uU0, uU1, 22.45, 22.75); c.uO(uU0 - 0.05, uU0 + 0.1, 22.6, 24.8); c.uO(uU1 - 0.1, uU1 + 0.05, 22.6, 24.8);

  /* ---- emissive LED coves (selective bloom): under every roof overhang */
  lb(emit, I.amber, uU0 - 0.4, uU1 + 0.4, 24.2, 24.34, 6.93, CEIL_U); lb(emit, I.amber, uU0 - 0.4, uU1 + 0.4, 47.66, 47.8, 6.93, CEIL_U);
  lb(emit, I.amber, uU0 - 0.5, uU0 - 0.36, 24.2, 47.8, 6.93, CEIL_U); lb(emit, I.amber, uU1 + 0.36, uU1 + 0.5, 24.2, 47.8, 6.93, CEIL_U);
  lb(emit, I.cool, -gU - 0.5, gU + 0.5, 26.2, 26.34, 3.6, CEIL_G); lb(emit, I.amber, -gU - 0.5, gU + 0.5, 52.76, 52.9, 3.6, CEIL_G);
  lb(emit, I.cyan, gU + 0.36, gU + 0.5, 26.2, 52.9, 3.6, CEIL_G); lb(emit, I.cyan, -gU - 0.5, -gU - 0.36, 26.2, 52.9, 3.6, CEIL_G);
  // ground-floor interior ceiling coves (visible through the tinted glass from outside too)
  lb(emit, I.amber, -gU + 0.3, gU - 0.3, 27.3, 27.55, 3.62, CEIL_G); lb(emit, I.amber, -gU + 0.3, gU - 0.3, 51.7, 51.95, 3.62, CEIL_G);
  lb(emit, I.amber, -gU + 0.3, -gU + 0.55, 27.55, 51.7, 3.62, CEIL_G); lb(emit, I.amber, gU - 0.55, gU - 0.3, 27.55, 51.7, 3.62, CEIL_G);
  // master suite ceiling cove (always visible through the glass band)
  wseg(emit, I.amber, 0.4, W - 0.4, 25.12, 25.4, 6.9, CEIL_U); wseg(emit, I.amber, 0.4, W - 0.4, 46.4, 46.68, 6.9, CEIL_U);
  wseg(emit, I.amber, 0.32, 0.6, 25.4, 46.4, 6.9, CEIL_U); wseg(emit, I.amber, W - 0.6, W - 0.32, 25.4, 46.4, 6.9, CEIL_U);
  wseg(emit, I.amber, L.wb - 2.6, L.wb + 2.6, 42.4, 42.52, 6.92, CEIL_U); wseg(emit, I.amber, L.wb - 2.6, L.wb + 2.6, 46.0, 46.12, 6.92, CEIL_U);
  wseg(emit, I.amber, L.wb - 2.6, L.wb - 2.48, 42.5, 46.0, 6.92, CEIL_U); wseg(emit, I.amber, L.wb + 2.48, L.wb + 2.6, 42.5, 46.0, 6.92, CEIL_U);
  // pit rim glow (sunken lounge)
  lb(emit, I.amber, P.u0, P.u0 + 0.05, P.v0, P.v1, 0.2, 0.26); lb(emit, I.amber, P.u1 - 0.05, P.u1, P.v0, P.v1, 0.2, 0.26);
  lb(emit, I.amber, P.u0, P.u1, P.v0, P.v0 + 0.05, 0.2, 0.26); lb(emit, I.amber, P.u0, P.u1, P.v1 - 0.05, P.v1, 0.2, 0.26);
}

/* ===================================================================================================== FURNITURE (built lazily) */
export function buildInterior(c: HouseCtx): THREE.Group {
  const { lb, I, M, L } = c;
  const { gU, uU0, uU1, U, W, wb } = L;
  const P = L.pit, dir = c.d.dir;
  const g = new THREE.Group();
  const B = new Bucket();
  const ib = (mat: THREE.Material, u0: number, u1: number, v0: number, v1: number, y0: number, y1: number) => lb(B, mat, u0, u1, v0, v1, y0, y1);
  const tb = (mat: THREE.Material, u0: number, u1: number, v0: number, v1: number, y0: number, y1: number, tile = 1.8) =>
    B.texBox(mat, c.X(Math.min(u0, u1)), c.X(Math.max(u0, u1)), y0, y1, Math.min(c.Z(v0), c.Z(v1)), Math.max(c.Z(v0), c.Z(v1)), tile);
  const rb = (mat: THREE.Material, u: number, y: number, v: number, w: number, h: number, dp: number, r: number, lean = 0, tile = 1.0) => B.rbox(mat, c.X(u), y, c.Z(v), w, h, dp, r, lean * dir, tile);
  const cyl = (mat: THREE.Material, u: number, v: number, r: number, y0: number, y1: number, seg = 12, r1 = r) => B.cyl(mat, c.X(u), c.Z(v), r, y0, y1, seg, r1);
  const wb_ = (mat: THREE.Material, w0: number, w1: number, v0: number, v1: number, y0: number, y1: number) => lb(B, mat, U(w0), U(w1), v0, v1, FU + y0, FU + y1);
  const rw = (mat: THREE.Material, w: number, y: number, v: number, sw: number, h: number, dp: number, r: number, lean = 0) => rb(mat, U(w), FU + y, v, sw, h, dp, r, lean);
  const plant = (u: number, v: number, y0: number, s = 1) => {
    cyl(I.pot, u, v, 0.26 * s, y0, y0 + 0.5 * s, 12, 0.2 * s); cyl(I.leaf, u, v, 0.03, y0 + 0.5 * s, y0 + 1.2 * s, 6);
    for (const [du, dv, dy] of [[0, 0, 1.45], [0.28, 0.1, 1.15], [-0.25, -0.15, 1.05], [0.05, 0.3, 0.95]]) B.sphere(I.leaf, c.X(u + du * s), y0 + dy * s, c.Z(v + dv * s), 0.36 * s, 0.9);
  };

  /* ---------- GROUND FLOOR: polished travertine, sunken L-sectional lounge, island kitchen, dining */
  tb(I.travertine, -gU, P.u0, IV0, IV1, FG - 0.005, FG + 0.001); tb(I.travertine, P.u1, gU, IV0, IV1, FG - 0.005, FG + 0.001);
  tb(I.travertine, P.u0, P.u1, IV0, P.v0, FG - 0.005, FG + 0.001); tb(I.travertine, P.u0, P.u1, P.v1, IV1, FG - 0.005, FG + 0.001);
  ib(I.rug, P.u0 + 1.3, P.u1 - 0.7, 36.3, 46.9, PIT_Y - 0.005, PIT_Y + 0.008);
  cyl(I.rug, 6.5, 30.8, 1.7, FG, FG + 0.012, 28);
  // sectional sofa in the pit (main run faces the TV, chaise returns along the front edge)
  const s0 = P.u0;
  ib(I.sofa, s0 + 0.05, s0 + 1.15, 36.2, 45.0, PIT_Y, 0.42); ib(I.sofa, s0 + 0.05, s0 + 0.4, 36.2, 45.0, 0.42, 1.0);
  ib(I.sofa, s0 + 0.05, s0 + 5.0, 35.05, 36.2, PIT_Y, 0.42); ib(I.sofa, s0 + 1.15, s0 + 5.0, 35.05, 35.4, 0.42, 0.98);
  for (const v of [37.7, 40.5, 43.3]) { rb(I.sofaLt, s0 + 0.78, 0.5, v, 0.85, 0.16, 2.75, 0.06); rb(I.sofaLt, s0 + 0.62, 0.78, v, 0.26, 0.52, 2.65, 0.1, 0.2); }
  for (const u of [s0 + 2.3, s0 + 4.0]) { rb(I.sofaLt, u, 0.5, 35.78, 1.65, 0.16, 0.85, 0.06); rb(I.sofaLt, u, 0.78, 35.52, 1.6, 0.5, 0.26, 0.1, -0.2); }
  rb(I.mustard, s0 + 0.85, 0.74, 37.1, 0.5, 0.42, 0.14, 0.05, 0.35); rb(I.teal, s0 + 0.85, 0.74, 44.0, 0.5, 0.42, 0.14, 0.05, 0.35);
  rb(I.pillowAcc, s0 + 4.5, 0.74, 35.85, 0.14, 0.42, 0.5, 0.05); rb(I.mustard, s0 + 1.7, 0.7, 35.85, 0.14, 0.42, 0.5, 0.05);
  c.gO(s0, s0 + 1.2, 36.0, 45.1); c.gO(s0, s0 + 5.1, 35.0, 36.3);
  // marble coffee table
  const ct = s0 + 5.4;
  ib(I.black, ct - 0.75, ct - 0.65, 40.1, 40.2, PIT_Y, 0.36); ib(I.black, ct + 0.65, ct + 0.75, 40.1, 40.2, PIT_Y, 0.36);
  ib(I.black, ct - 0.75, ct - 0.65, 42.0, 42.1, PIT_Y, 0.36); ib(I.black, ct + 0.65, ct + 0.75, 42.0, 42.1, PIT_Y, 0.36);
  ib(I.marble, ct - 0.95, ct + 0.95, 39.95, 42.25, 0.36, 0.43); c.gO(ct - 0.95, ct + 0.95, 39.95, 42.25);
  rb(I.brass, ct, 0.5, 41.1, 0.3, 0.1, 0.3, 0.04);
  plant(P.u1 - 0.5, P.v1 - 0.5, PIT_Y, 1.1);
  // wall-mounted widescreen TV + floating media console
  ib(I.black, gU - 0.12, gU, 39.92, 43.08, 1.05, 2.85);
  const tv = new THREE.Mesh(new THREE.PlaneGeometry(2.9, 1.65), I.screen);
  tv.position.set(c.X(gU - 0.125), 1.95, c.Z(41.5)); tv.rotation.y = -Math.PI / 2; g.add(tv);
  ib(I.cabinet, gU - 0.55, gU - 0.02, 38.8, 44.2, 0.4, 0.78); ib(I.amber, gU - 0.5, gU - 0.05, 38.9, 44.1, 0.36, 0.4); ib(I.black, gU - 0.56, gU - 0.54, 38.8, 44.2, 0.4, 0.78);
  ib(I.cool, gU - 0.04, gU - 0.02, 39.9, 43.1, 2.85, 2.9); ib(I.cool, gU - 0.04, gU - 0.02, 39.9, 43.1, 1.01, 1.05);
  // kitchen along the left wall + island
  const kx = -gU;
  ib(I.cabinet, kx, kx + 0.72, 29.5, 49.5, FG, 1.1); ib(I.quartz, kx, kx + 0.76, 29.5, 49.5, 1.1, 1.16);
  ib(I.black, kx + 0.15, kx + 0.6, 38, 40, 1.155, 1.17); ib(I.steel, kx + 0.1, kx + 0.14, 39, 39.1, 1.16, 1.45); ib(I.black, kx + 0.1, kx + 0.65, 43, 45.4, 1.155, 1.17);
  ib(I.cabinetLt, kx, kx + 0.4, 30.5, 36.5, 2.0, 3.3); ib(I.cabinetLt, kx, kx + 0.4, 41, 49, 2.0, 3.3);
  ib(I.amber, kx + 0.4, kx + 0.44, 30.5, 36.5, 1.98, 2.02); ib(I.amber, kx + 0.4, kx + 0.44, 41, 49, 1.98, 2.02);
  ib(I.steel, kx, kx + 0.85, 27.6, 29.5, FG, 2.3); ib(I.cabinet, kx, kx + 0.7, 49.5, 51.9, FG, 3.0);
  c.gO(kx, kx + 0.85, 27.4, 51.9);
  const ix = kx + 4.4;
  ib(I.cabinet, ix, ix + 1.3, 34.5, 41, FG, 1.1); ib(I.quartz, ix - 0.1, ix + 1.4, 34.4, 41.1, 1.1, 1.17); ib(I.quartz, ix - 0.1, ix, 34.4, 41.1, FG, 1.1);
  ib(I.amber, ix + 1.3, ix + 1.34, 34.6, 40.9, 0.5, 0.54); c.gO(ix - 0.1, ix + 1.4, 34.4, 41.1);
  for (const v of [35.4, 37.1, 38.8, 40.5]) { cyl(I.black, ix + 1.95, v, 0.04, FG, FG + 0.68, 6); cyl(I.sofaLt, ix + 1.95, v, 0.22, FG + 0.68, FG + 0.78, 14); }
  for (const v of [36.0, 37.75, 39.5]) { cyl(I.black, ix + 0.65, v, 0.01, 2.6, CEIL_G, 4); cyl(I.shade, ix + 0.65, v, 0.2, 2.45, 2.62, 16, 0.12); }
  // dining table + six chairs + linear pendant
  ib(I.oak, -10.5, -5.3, 44.2, 45.6, 0.98, 1.04); for (const u of [-10.3, -5.5]) for (const v of [44.35, 45.45]) ib(I.black, u - 0.04, u + 0.04, v - 0.04, v + 0.04, FG, 0.98);
  c.gO(-10.6, -5.2, 44.1, 45.7);
  for (const u of [-9.6, -7.9, -6.2]) for (const sd of [-1, 1]) {
    const cv = sd < 0 ? 43.35 : 46.45;
    ib(I.black, u - 0.04, u + 0.04, cv - 0.04, cv + 0.04, FG, 0.7); ib(I.sofaLt, u - 0.23, u + 0.23, cv - 0.23, cv + 0.23, 0.7, 0.78);
    ib(I.sofaLt, u - 0.23, u + 0.23, cv + sd * 0.19, cv + sd * 0.25, 0.78, 1.3);
  }
  ib(I.shade, -9.8, -6.0, 44.7, 44.9, 2.62, 2.7); ib(I.black, -9.4, -9.38, 44.78, 44.82, 2.7, CEIL_G); ib(I.black, -6.4, -6.38, 44.78, 44.82, 2.7, CEIL_G);
  plant(-gU + 1.6, 28.6, FG, 1.2); plant(8.7, 28.1, FG, 1.0); plant(4.4, 28.1, FG, 0.9);
  // marble console + art in the entrance hall
  ib(I.marble, 9.4, 10.2, 29.2, 32.2, 0.95, 1.0); ib(I.black, 9.45, 9.5, 29.25, 29.3, FG, 0.95); ib(I.black, 9.45, 9.5, 32.1, 32.15, FG, 0.95); ib(I.black, 10.1, 10.15, 29.25, 29.3, FG, 0.95); ib(I.black, 10.1, 10.15, 32.1, 32.15, FG, 0.95);
  c.gO(9.35, 10.25, 29.1, 32.3);
  ib(I.brass, 9.9, 10.0, 30.2, 30.6, 1.0, 1.35); rb(I.brass, 9.95, 1.3, 30.4, 0.3, 0.3, 0.3, 0.14);

  /* ---------- MASTER SUITE: marble landing, oak bedroom, walk-in closet, statement king bed */
  const ua = Math.min(U(0.3), U(6.4)), ub = Math.max(U(0.3), U(6.4));
  tb(I.travertine, ua, ub, 25.1, STAIR.vTop, FU - 0.03, FU + 0.001); tb(I.travertine, ua, ub, STAIR.vBot, 46.7, FU - 0.03, FU + 0.001);
  tb(I.travertine, ua, STAIR.u0, STAIR.vTop, STAIR.vBot, FU - 0.03, FU + 0.001); tb(I.travertine, STAIR.u1, ub, STAIR.vTop, STAIR.vBot, FU - 0.03, FU + 0.001);
  tb(I.oak, U(6.4), U(W - 0.3), 25.1, 46.7, FU - 0.03, FU + 0.001, 2.4);
  tb(I.travertine, uU0 + 0.1, uU1 - 0.1, 22.7, 24.8, FU - 0.03, FU + 0.001); // balcony deck
  plant(U(5.4), 44.8, FU, 1.1); plant(U(1.2), 26.2, FU, 0.9);
  ib(I.marble, U(1.0) - 0.4, U(1.0) + 0.4, 38, 42, FU + 0.7, FU + 0.76); ib(I.black, U(1.0) - 0.35, U(1.0) - 0.3, 38.05, 41.95, FU, FU + 0.7);
  c.uO(U(1.0) - 0.4, U(1.0) + 0.4, 38, 42);
  // king bed
  const bw_ = (mat: THREE.Material, d0: number, d1: number, v0: number, v1: number, y0: number, y1: number) => wb_(mat, wb + d0, wb + d1, v0, v1, y0, y1);
  ib(I.rugBed, U(wb - 2.5), U(wb + 2.5), 42.0, 46.6, FU, FU + 0.014);
  bw_(I.black, -2.5, 2.5, 46.6, 46.64, 0.02, 2.95); // wall-hung wood-slat feature panel
  for (let i = 0; i < 31; i++) bw_(I.slat, -2.4 + i * 0.16, -2.4 + i * 0.16 + 0.09, 46.52, 46.62, 0.02, 2.95);
  bw_(I.amber, -2.5, 2.5, 46.55, 46.6, 2.9, 2.95); bw_(I.amber, -2.5, -2.45, 46.55, 46.6, 0.02, 2.9); bw_(I.amber, 2.45, 2.5, 46.55, 46.6, 0.02, 2.9);
  for (let i = -2; i <= 2; i++) rw(I.headFab, wb + i * 0.53, 0.88, 46.3, 0.5, 1.5, 0.2, 0.09); // oversized padded channel headboard
  rw(I.headFab, wb, 0.4, 46.42, 2.7, 0.7, 0.2, 0.05);
  rw(I.bedFrame, wb, 0.25, 45.26, 2.26, 0.3, 2.34, 0.06); // low-profile upholstered platform
  bw_(I.amber, -1.08, 1.08, 44.12, 44.18, 0.04, 0.1); bw_(I.amber, -1.08, 1.08, 46.3, 46.36, 0.04, 0.1); bw_(I.amber, -1.1, -1.04, 44.15, 46.35, 0.04, 0.1); bw_(I.amber, 1.04, 1.1, 44.15, 46.35, 0.04, 0.1); // under-bed LED strip
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 4.8), I.bedGlow); glow.rotation.x = -Math.PI / 2; glow.position.set(c.X(U(wb)), FU + 0.02, c.Z(45.2)); g.add(glow);
  rw(I.quilt, wb, 0.575, 45.22, 2.02, 0.35, 2.06, 0.09); // thick quilted mattress
  rw(I.duvet, wb, 0.8, 44.88, 2.14, 0.14, 1.45, 0.06); // duvet over the foot of the bed
  rw(I.duvet, wb, 0.6, 44.16, 2.14, 0.5, 0.1, 0.04); rw(I.duvet, wb - 1.04, 0.62, 44.88, 0.1, 0.44, 1.45, 0.04); rw(I.duvet, wb + 1.04, 0.62, 44.88, 0.1, 0.44, 1.45, 0.04);
  rw(I.throwM, wb, 0.9, 44.62, 1.95, 0.06, 0.62, 0.03); rw(I.throwM, wb, 0.93, 44.5, 1.95, 0.05, 0.34, 0.02); // folded luxury throw
  for (const s of [-1, 1]) {
    rw(I.pillow, wb + s * 0.52, 0.92, 45.95, 0.92, 0.2, 0.56, 0.09, 0.28); // back row
    rw(I.pillowAcc, wb + s * 0.46, 1.0, 45.5, 0.62, 0.17, 0.44, 0.08, 0.34); // front row, layered on top
  }
  rw(I.mustard, wb, 0.98, 45.25, 0.9, 0.1, 0.32, 0.05, 0.35); // lumbar accent
  for (const s of [-1, 1]) { // twin nightstands with glowing bedside lamps
    const n = wb + s * 1.62;
    bw_(I.cabinet, s * 1.37 + (s < 0 ? -0.5 : 0), s * 1.37 + (s < 0 ? 0 : 0.5), 46.2, 46.68, 0.28, 0.72); bw_(I.black, s * 1.37 + (s < 0 ? -0.5 : 0), s * 1.37 + (s < 0 ? 0 : 0.5), 46.18, 46.2, 0.42, 0.46);
    bw_(I.amber, s * 1.37 + (s < 0 ? -0.5 : 0), s * 1.37 + (s < 0 ? 0 : 0.5), 46.2, 46.68, 0.22, 0.26);
    cyl(I.brass, U(n), 46.45, 0.07, FU + 0.72, FU + 0.95, 10); cyl(I.shade, U(n), 46.45, 0.17, FU + 0.95, FU + 1.24, 16, 0.12);
  }
  rw(I.bedFrame, wb, 0.22, 43.45, 1.7, 0.4, 0.55, 0.06);
  c.uO(U(wb - 1.9), U(wb + 1.9), 44.1, 46.7); c.uO(U(wb - 0.85), U(wb + 0.85), 43.15, 43.75);
  // lounge chair + side table by the balcony
  rw(I.sofa, wb + 5.2, 0.3, 28.0, 0.9, 0.3, 0.9, 0.08); rw(I.sofa, wb + 5.2, 0.7, 28.4, 0.9, 0.6, 0.2, 0.08, 0.1); c.uO(U(wb + 4.7), U(wb + 5.7), 27.5, 28.5);
  // walk-in closet (partition + wardrobes + dresser island + mirror)
  wb_(M.concrete, W - 6.8, W - 6.5, 40.5, 46.7, 0, 3.05); wb_(M.concrete, W - 6.8, W - 0.3, 38.4, 38.7, 0, 3.05);
  c.uO(U(W - 6.8), U(W - 6.5), 40.5, 46.7); c.uO(U(W - 6.8), U(W - 0.3), 38.4, 38.7);
  wb_(I.amber, W - 6.8, W - 0.3, 38.4, 38.7, 2.95, 3.0);
  wb_(I.cabinet, W - 1.2, W - 0.3, 39, 46.7, 0, 2.95); wb_(I.amber, W - 1.24, W - 1.2, 39, 46.7, 0.1, 2.9);
  for (let v = 39.9; v < 46.6; v += 1.12) wb_(I.black, W - 1.26, W - 1.2, v, v + 0.03, 0.02, 2.95);
  wb_(I.cabinetLt, W - 6.5, W - 1.2, 46.0, 46.7, 0, 2.95);
  for (let k = 0; k < 4; k++) for (let i = 0; i < 9; i++) wb_([I.clothA, I.clothB, I.clothC, I.clothD][(i + k) % 4], W - 6.3 + i * 0.5, W - 6.3 + i * 0.5 + 0.38, 45.5, 45.95, 0.3 + k * 0.62, 0.3 + k * 0.62 + 0.18);
  wb_(I.amber, W - 6.5, W - 1.2, 45.96, 46.0, 2.9, 2.95);
  wb_(I.cabinet, W - 4.6, W - 2.6, 41.4, 43.4, 0, 0.9); wb_(I.marble, W - 4.7, W - 2.5, 41.3, 43.5, 0.9, 0.96);
  wb_(I.mirror, W - 6.5, W - 6.46, 41.2, 45.6, 0.2, 2.5); wb_(I.brass, W - 6.5, W - 6.44, 41.15, 41.2, 0.2, 2.5); wb_(I.brass, W - 6.5, W - 6.44, 45.6, 45.65, 0.2, 2.5);
  c.uO(U(W - 1.2), U(W - 0.3), 39, 46.7); c.uO(U(W - 6.5), U(W - 1.2), 45.95, 46.7); c.uO(U(W - 4.6), U(W - 2.6), 41.4, 43.4);
  wb_(I.oak, W - 6.5, W - 0.3, 38.7, 46.0, -0.03, 0.001);

  B.build(g, false, true);
  return g;
}
