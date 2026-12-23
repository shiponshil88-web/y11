import { clamp } from './math';

/**
 * BONNIE'S PUH: the shape of the cave as pure maths (no three.js), shared by the mesh builder, the collision walls,
 * the on-foot ground height, and the hole that is cut into the beach sand.
 *
 * The cave is a "lens" heightfield: every (x, z) has a floor height and a ceiling height.  Inside the footprint the gap between
 * them grows like sqrt(depth-from-the-edge), so the walls are steep at the edge and the roof arches over the middle.
 *   - ramp: from the mouth at x = ox (ground level) the floor slopes west / down to -depth, under a big flared pink dome
 *   - then a hub grotto, a north gallery + chamber, a south gallery + chamber and a west offshoot ("the heart")
 */
export const CV = {
  ox: -480, oz: 462, // mouth (ramp top) on the outer edge of the beach, facing east (towards the city)
  depth: 7.2, rampLen: 34,
  hwRamp: 4.2, hwMouth: 6.8, // half widths of the ramp / of the flared mouth
  x0: -558, x1: -480, z0: 410, z1: 508, // mesh grid bounds
  wallPad: 0.9, // walkers keep this far from the rock
};

const rot = (n: number) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };
const h2 = (i: number, j: number) => rot(i * 12.9898 + j * 78.233 + 3.7);
const sm = (t: number) => t * t * (3 - 2 * t);
/** smooth value noise in -1..1 */
export function vnoise(x: number, z: number): number {
  const i = Math.floor(x), j = Math.floor(z), fx = sm(x - i), fz = sm(z - j);
  const a = h2(i, j), b = h2(i + 1, j), c = h2(i, j + 1), d = h2(i + 1, j + 1);
  return (a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz) * 2 - 1;
}
const smoothstep = (a: number, b: number, x: number) => sm(clamp((x - a) / (b - a), 0, 1));

const { ox, oz } = CV;
/** chambers (centre, radius) and galleries (segment, half width) */
export const CHAMBERS = {
  hub: { x: ox - 44, z: oz, r: 9.5 },
  north: { x: ox - 54, z: oz - 30, r: 8 },
  south: { x: ox - 50, z: oz + 34, r: 6.8 },
  heart: { x: ox - 70, z: oz + 2, r: 5.6 },
};
const GALLERIES: [number, number, number, number, number][] = [
  [CHAMBERS.hub.x, CHAMBERS.hub.z, CHAMBERS.north.x, CHAMBERS.north.z, 3.3],
  [CHAMBERS.hub.x, CHAMBERS.hub.z, CHAMBERS.south.x, CHAMBERS.south.z, 3.2],
  [ox - 52, oz, CHAMBERS.heart.x, CHAMBERS.heart.z, 3.0],
];

function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax, dz = bz - az;
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz), 0, 1);
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}

/** how far inside the passage a point is, in metres (> 0 = open air, <= 0 = rock); noisy so the walls are irregular */
export function depthIn(x: number, z: number): number {
  const s = ox - x; // distance down the ramp
  const hw = CV.hwRamp + (CV.hwMouth - CV.hwRamp) * Math.exp(-Math.max(s, 0) / 5);
  let d = hw - Math.abs(z - oz) - 6 * smoothstep(32, 40, s);
  for (const c of Object.values(CHAMBERS)) d = Math.max(d, c.r - Math.hypot(x - c.x, z - c.z));
  for (const g of GALLERIES) d = Math.max(d, g[4] - segDist(x, z, g[0], g[1], g[2], g[3]));
  // irregular rock walls (fade out at the mouth so the entrance stays a clean, symmetric arch)
  const n = vnoise(x * 0.21, z * 0.21) * 0.6 + vnoise(x * 0.55 + 9, z * 0.55 - 4) * 0.22;
  return d + n * smoothstep(2, 12, s) + 0.25 * vnoise(x * 0.4, z * 0.4) * (1 - smoothstep(2, 12, s));
}

/** floor height: ground level at the mouth, sloping down the ramp, flat inside */
export function floorY(x: number, _z: number): number {
  const s = ox - x;
  if (s <= 0) return 0;
  if (s >= CV.rampLen) return -CV.depth;
  return -CV.depth * (s / CV.rampLen);
}

/** floor -> ceiling gap for a point that is `d` metres inside the footprint (0 outside) */
export function gapAt(x: number, z: number, d: number): number {
  if (d <= 0) return 0;
  const s = ox - x;
  let g = 3.5 * Math.pow(clamp(d / 3.4, 0, 1), 0.52) + 0.3 * Math.max(0, d - 3.4);
  g += 2.9 * Math.exp(-Math.max(s, 0) / 9) * smoothstep(0, 2.6, d); // grand, high entrance
  g *= 1 + 0.1 * vnoise(x * 0.33 + 5, z * 0.33 - 2);
  return Math.max(0, g);
}

export function ceilYAt(x: number, z: number): number {
  const d = depthIn(x, z);
  return floorY(x, z) + gapAt(x, z, d);
}

/** is (x, z) near enough to the cave to matter (cheap bounding test) */
export const inCaveBox = (x: number, z: number, pad = 0) => x > CV.x0 - pad && x < CV.x1 + 8 + pad && z > CV.z0 - pad && z < CV.z1 + pad;

/** the dome above the ramp that stands on the sand (solid for cars / people outside the cave): a flared trapezoid */
export const DOME_POLY: [number, number][] = [
  [ox - 1.6, oz - 7.9], [ox - 1.6, oz + 7.9], [ox - 9, oz + 6.9], [ox - 27, oz + 5.7], [ox - 27, oz - 5.7], [ox - 9, oz - 6.9],
];
