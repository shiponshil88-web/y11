import { fbm } from './noise';
import { clamp } from './math';
import { RING_IN, RING_OUT } from './config';

/**
 * GULF DESERT HIGHWAY + SAND DUNES: pure maths (no three.js) shared by the terrain mesh, the car physics, the minimap and the full map.
 * World: the 4-lane DESERT HIGHWAY leaves the east end of the central avenue (z = 0), crosses the fringe ring and sweeps ~3.2 km east into
 * the dunes. Everything is a function of (x, z): road centre-line zc(x), road height yRoad(x), dune field, rest-stop pad, camp valley.
 */
const TAU = Math.PI * 2;
export const sstep = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export const DX0 = RING_OUT; // west edge of the desert terrain (the outer edge of the fringe ring, x = 523)
export const DX1 = 3330, DZ = 1400; // drivable desert box: x = 555 .. 3330, |z| <= 1400
export const PW = 16; // paved half-width (HAJWALA highway: 4 lanes + 1.8 m median + 7.7 m paved run-off shoulders each side = 32 m wide)
/** paved half-width at highway param x: the old 10.8 m width where the highway leaves the city ring, widening smoothly to PW in the open desert */
export const pwAt = (x: number) => 10.8 + (PW - 10.8) * sstep(560, 780, x);
export const MED = 0.9; // half-width of the painted median
export const LANE_W = 3.7;
export const HWY_X0 = RING_IN; // the highway starts where the central avenue ends
export const PLAZA_X = 3200, PLAZA_R = 28; // dead-end turn-around plaza

/* ------------------------------------------------------------------ road centre-line + height */
export function zc(x: number): number {
  if (x <= 760) return 0;
  const u = x - 760, r = sstep(0, 600, u);
  return r * (240 * Math.sin((TAU * u) / 2800) + 50 * Math.sin((TAU * u) / 1100 + 0.6));
}
export const zcd = (x: number) => (zc(x + 0.75) - zc(x - 0.75)) / 1.5;

const yBase = (x: number) => { const r = sstep(560, 1100, x); return r * (2.8 * Math.sin((x - 560) / 840) + 1.2 * Math.sin((x - 560) / 330 + 1)); };
const REST_YP = yBase(1510);
/** asphalt height of the highway at param x (flat through the rest-stop section) */
export function yRoad(x: number): number {
  const rf = sstep(1330, 1425, x) * (1 - sstep(1595, 1690, x));
  return mix(yBase(x), REST_YP, rf);
}

export interface HQ { xs: number; zs: number; ds: number; L: number; lat: number }
const HS: HQ = { xs: 0, zs: 0, ds: 0, L: 1, lat: 0 };
/** nearest point on the centre-line (param xs) + signed lateral offset (positive = right-hand / south side when driving east) */
export function hwyQ(x: number, z: number, o: HQ = HS): HQ {
  let xs = x;
  for (let i = 0; i < 3; i++) { const ds = zcd(xs); xs += ((x - xs) + (z - zc(xs)) * ds) / (1 + ds * ds); }
  const ds = zcd(xs), zs = zc(xs), L = Math.sqrt(1 + ds * ds);
  o.xs = xs; o.zs = zs; o.ds = ds; o.L = L; o.lat = ((z - zs) - (x - xs) * ds) / L;
  return o;
}

/* ------------------------------------------------------------------ rest stop (DESERT STOP): lot in a road-aligned frame */
export const REST = (() => {
  const xr = 1510, zr = zc(xr), phi = Math.atan(zcd(xr));
  return { x: xr, z: zr, phi, yaw: -phi, c: Math.cos(phi), s: Math.sin(phi), y: REST_YP, a0: -85, a1: 85, b0: PW - 4, b1: 84 };
})();
/** world -> rest-stop local (a along the highway, b to the right / south) */
export const restLocal = (x: number, z: number): [number, number] => {
  const dx = x - REST.x, dz = z - REST.z;
  return [dx * REST.c + dz * REST.s, -dx * REST.s + dz * REST.c];
};
export const restWorld = (a: number, b: number): [number, number] => [REST.x + a * REST.c - b * REST.s, REST.z + a * REST.s + b * REST.c];
export const sdBox = (px: number, pz: number, cx: number, cz: number, hx: number, hz: number) => {
  const dx = Math.abs(px - cx) - hx, dz = Math.abs(pz - cz) - hz;
  return Math.hypot(Math.max(dx, 0), Math.max(dz, 0)) + Math.min(Math.max(dx, dz), 0);
};
const padSd = (x: number, z: number) => {
  if (x < REST.x - 160 || x > REST.x + 160) return 1e3;
  const [a, b] = restLocal(x, z);
  return sdBox(a, b, 0, (REST.b0 + REST.b1) / 2, REST.a1, (REST.b1 - REST.b0) / 2);
};
export const inRestStop = (x: number, z: number) => { if (x < REST.x - 120 || x > REST.x + 120) return false; const [a, b] = restLocal(x, z); return Math.abs(a) < 88 && b > PW - 3 && b < 90; };

/* ------------------------------------------------------------------ DUNES 4X4 RENTALS: flat yard on the south shoulder, where the highway meets the dunes */
export const HUB = { x0: 648, x1: 740, z0: 12, z1: 100, x: 694, z: 56 };
const hubSd = (x: number, z: number) => sdBox(x, z, (HUB.x0 + HUB.x1) / 2, (HUB.z0 + HUB.z1) / 2, (HUB.x1 - HUB.x0) / 2, (HUB.z1 - HUB.z0) / 2);
export const inHub = (x: number, z: number) => hubSd(x, z) < 1;

/* ------------------------------------------------------------------ main desert camp oasis (dune valley, south of the highway) */
export const CAMP = (() => {
  const x = 2300, z = zc(x) + 330;
  return { x, z, y: 1.6, r0: 66, r1: 170, yaw: 0, pond: { x: x - 34, z: z - 30, r: 8.5 } };
})();
/** AL BADAYER DESERT CAMP compound layout (radius ~55 m). Local frame = world offset from CAMP (yaw 0): +x east, +z south, the highway lies to the NORTH (-z) */
export const CAMP_L = (() => {
  const torches: [number, number][] = [];
  for (let i = 0; i < 30; i++) { const a = (i / 30) * TAU, x = Math.cos(a) * 51, z = Math.sin(a) * 51; if (z < -40 && Math.abs(x) < 7) continue; torches.push([x, z]); } // gap = north gate
  torches.push([-5, -46], [5, -46]); // flank the gate sign
  return {
    R: 55,
    fire: { x: 0, z: 0, r: 2.3 },
    majlis: { x: 0, z: 30, w: 24, d: 12 },
    bbq: { x: -21, z: -9, len: 8 },
    lot: { x: 28, z: -20, w: 24, d: 20 },
    tables: [[-27, 6], [-27, 14], [-35, 10]] as [number, number][],
    sign: { x: 0, z: -44 },
    torches,
  };
})();
/** true where a palm / prop must not stand (fire plaza, BBQ, Majlis, parking lot, picnic tables, gate) */
export function campBlocked(lx: number, lz: number): boolean {
  const L = CAMP_L;
  if (Math.hypot(lx, lz) < 11) return true;
  if (Math.hypot(lx - L.bbq.x, lz - L.bbq.z) < 9) return true;
  if (Math.abs(lx - L.majlis.x) < L.majlis.w / 2 + 6 && Math.abs(lz - L.majlis.z) < L.majlis.d / 2 + 6) return true;
  if (Math.abs(lx - L.lot.x) < L.lot.w / 2 + 4 && Math.abs(lz - L.lot.z) < L.lot.d / 2 + 4) return true;
  for (const [tx, tz] of L.tables) if (Math.hypot(lx - tx, lz - tz) < 6) return true;
  if (Math.abs(lx) < 8 && lz < -30) return true;
  if (Math.hypot(lx + 34, lz + 30) < 10) return true; // the pond
  return false;
}

/* ------------------------------------------------------------------ dunes */
const W1 = 0.62, W2 = 0.62 + 0.38;
const C1 = Math.cos(W1), S1 = Math.sin(W1), C2 = Math.cos(W2), S2 = Math.sin(W2);
/** wind-swept dune profile: gentle windward ramp, sharp (slightly rounded) crest, steeper smooth slip-face. u = phase, returns 0..~0.95 */
function crest(u: number): number {
  const a = 0.7, t = u - Math.floor(u);
  const rise = Math.pow(t / a, 1.45), fall = Math.pow((1 - t) / (1 - a), 1.2);
  const k = 0.16, h = clamp(0.5 + (0.5 * (fall - rise)) / k, 0, 1);
  return fall * (1 - h) + rise * h - k * h * (1 - h);
}
function duneField(x: number, z: number): number {
  const fadeX = sstep(600, 760, x);
  if (fadeX <= 0) return 0;
  const env = sstep(850, 2300, x); // dunes grow from low rolling swells to tall Gulf megadunes
  const wx = (fbm(x * 0.0017 + 11.3, z * 0.0017 + 2.7, 3) - 0.5) * 170;
  const wz = (fbm(x * 0.0017 - 4.1, z * 0.0017 + 19.6, 3) - 0.5) * 170;
  const px = x + wx, pz = z + wz;
  const amp = 0.3 + 0.7 * sstep(0.32, 0.68, fbm(x * 0.0011 + 40, z * 0.0011 - 7, 3));
  const u1 = (px * C1 + pz * S1) / 186;
  const u2 = ((px + 37) * C2 + pz * S2) / 79 + (fbm(x * 0.006, z * 0.006, 2) - 0.5) * 1.2;
  const a1 = (4 + 20 * env) * amp, a2 = (1.4 + 3.6 * env) * amp;
  const base = (3 + 5 * env) * fbm(x * 0.0026 + 3.3, z * 0.0026 - 8.8, 3);
  return fadeX * (a1 * crest(u1) + a2 * crest(u2) + base);
}

/** distance to the nearest paved surface (negative inside): highway, rest-stop lot, turn-around plaza */
export function pavedDist(x: number, z: number): number {
  const q = hwyQ(x, z);
  let d = q.xs <= PLAZA_X ? Math.abs(q.lat) - pwAt(q.xs) : 1e3;
  d = Math.min(d, Math.hypot(x - PLAZA_X, z - zc(PLAZA_X)) - PLAZA_R, padSd(x, z), hubSd(x, z));
  return d;
}

/** the whole drivable desert height field (0 west of the ring) */
export function terrainH(x: number, z: number): number {
  if (x < DX0) return 0;
  let h = duneField(x, z);
  // camp valley: a bowl of tall dunes around a flat sandy floor
  const dcx = x - CAMP.x, dcz = z - CAMP.z;
  if (Math.abs(dcx) < 420 && Math.abs(dcz) < 420) {
    const dc = Math.hypot(dcx, dcz);
    const bowl = 9 * sstep(80, 170, dc) * (1 - sstep(200, 330, dc));
    h = mix(CAMP.y, h + bowl, sstep(CAMP.r0, CAMP.r1, dc));
    const dp = Math.hypot(x - CAMP.pond.x, z - CAMP.pond.z);
    h -= 0.7 * (1 - sstep(CAMP.pond.r - 3, CAMP.pond.r + 3, dp));
  }
  // paved surfaces + embankments
  const q = hwyQ(x, z);
  const pd = Math.hypot(x - PLAZA_X, z - zc(PLAZA_X)) - PLAZA_R;
  let rd = q.xs <= PLAZA_X ? Math.abs(q.lat) - pwAt(q.xs) : 1e3;
  rd = Math.min(rd, pd, padSd(x, z), hubSd(x, z));
  if (rd < 85) {
    const yr = yRoad(Math.min(q.xs, PLAZA_X));
    if (rd <= 0) return yr;
    const base = yr - 0.3 * sstep(560, 900, x) * sstep(0, 4, rd);
    h = mix(base, h, sstep(2, 85, rd));
  }
  return h;
}
/** groundH hook for the city: null while still inside the city / fringe ring */
export const desertGroundH = (x: number, z: number): number | null => (x < DX0 + 0.6 ? null : terrainH(x, z));

/** 0 on tarmac, 1 on loose sand (smooth over the first 2.5 m): drives the dune-bashing physics + the sand plumes */
export function sandAmt(x: number, z: number): number {
  if (x < DX0 + 2) return 0;
  return sstep(0.2, 2.8, pavedDist(x, z));
}
export const inDesert = (x: number, z: number) => x > DX0 + 32 && x < DX1 + 4 && Math.abs(z) < DZ + 4;

/** positive inside the drivable desert: union with the city box in the world-edge obstacle */
export function desertSdFree(x: number, z: number): number {
  if (x < 440) return -1e3;
  const box = -sdBox(x, z, (DX0 + 32 + DX1) / 2, 0, (DX1 - DX0 - 32) / 2, DZ);
  const cor = -sdBox(x, z, 540, 0, 100, PW + 6);
  return Math.max(box, cor);
}

/* ------------------------------------------------------------------ map data (minimap + full map) */
export const DESERT_MAP = (() => {
  const highway: [number, number][] = [];
  for (let x = HWY_X0; x < PLAZA_X; x += 50) highway.push([x, zc(x)]);
  highway.push([PLAZA_X, zc(PLAZA_X)]);
  const at = (x: number, lat: number): [number, number] => { const ds = zcd(x), L = Math.sqrt(1 + ds * ds); return [x - (ds / L) * lat, zc(x) + lat / L]; };
  const sgn = (x: number, text: string, sub: string) => { const [px, pz] = at(x, PW + 5); return { x: px, z: pz, xs: x, text, sub }; };
  return {
    x0: DX0, x1: DX1, z0: -DZ, z1: DZ, pw: PW, highway,
    rest: { x: REST.x, z: REST.z + 46, name: 'DESERT STOP', sub: 'FUEL · REST AREA' },
    rental: { x: HUB.x, z: HUB.z, name: 'DUNES 4X4 RENTALS', sub: '6 GULF 4X4s · TUNING YARD' },
    camp: { x: CAMP.x, z: CAMP.z, name: 'AL BADAYER DESERT CAMP', sub: 'MAJLIS · BONFIRE · BBQ · PARKING' },
    plaza: { x: PLAZA_X, z: zc(PLAZA_X), r: PLAZA_R },
    dunes: [
      { x: 2650, z: -560, name: 'GULF SAND DUNES', sub: 'DUNE BASHING ZONE' },
      { x: 1950, z: 820, name: 'SAND DUNES', sub: 'WIND-SWEPT CRESTS' },
    ],
    pin: { x: 1500, z: zc(1500) - 30, name: 'DESERT HIGHWAY', sub: '4 LANES · HAJWALA · 3.2 KM' },
    signs: [
      sgn(618, 'DUNES 2 KM', 'GULF DESERT'),
      sgn(1020, 'REST STOP 500 M', 'FUEL · FOOD'),
      sgn(1250, 'DESERT CAMP 5 KM', 'MAJLIS OASIS'),
      sgn(1950, 'DUNES 1 KM', 'OFF-ROAD ONLY'),
      sgn(2150, 'DESERT CAMP', 'EXIT · OFF-ROAD'),
      sgn(3040, 'END OF HIGHWAY', 'TURN AROUND'),
    ],
  };
})();
