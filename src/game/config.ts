/**
 * City layout (units = metres). Right-side traffic: cars keep to the RIGHT of their direction of travel.
 *
 * World axes: +x = East, -z = North.  Car models face -z.
 * 5 x 5 avenue lines  ->  4 x 4 mega-blocks = 16 plots (plus a fringe ring of towers around the city).
 */
export const P = 200; // avenue pitch (node spacing)
export const NODES = 5; // avenue lines 0..4
export const NBLK = 4; // mega-blocks per side (4 x 4 = 16 plots)
export const CEN = (NODES - 1) / 2; // index of the central avenue line
export const W = 13; // half-width of an avenue (3 lanes + median + shoulder)
export const MED_HW = 2.0; // half-width of raised centre median
export const LANE_W = 3.6;
export const LANE_O = [3.8, 7.4, 11.0]; // lateral lane-centre offsets from avenue centre (0 = inner/median lane)
export const RF = 38; // fillet radius of every block corner (no sharp corners)
export const SLIP_W = 3.8; // slip road width
export const CURB_H = 0.12; // low, drivable kerb (see RAMP_W: every kerb is a smooth bevel ramp)
export const RAMP_W = 0.6; // horizontal run of the kerb bevel ramp
export const SETBACK = 7; // sidewalk depth before building footprints
export const HALF = ((NODES - 1) / 2) * P; // 400
export const RING_IN = HALF + W; // 413
export const RING_OUT = RING_IN + 110;
export const STOP_D = 20.3; // stop line distance from node centre
export const MEDIAN_PIECES: [number, number][] = [
  [26, 92],
  [108, 174],
];

export const nodeX = (i: number) => (i - CEN) * P;
export const nodeZ = (j: number) => (j - CEN) * P;
export const nodeOK = (i: number, j: number) => i >= 0 && i < NODES && j >= 0 && j < NODES;
export const blockOK = (i: number, j: number) => i >= 0 && i < NBLK && j >= 0 && j < NBLK;

/** N, E, S, W */
export const DIRV: [number, number][] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];
/** yaw (rotation.y) of a car whose forward vector is DIRV[d] */
export const DIR_YAW = [0, -Math.PI / 2, Math.PI, Math.PI / 2];

/** For a corner of a node given by signs (sx,sz) -> heading of the approach whose right-hand corner it is. */
export function approachForCorner(sx: number, sz: number): number {
  if (sx > 0 && sz > 0) return 0; // northbound, coming from the south
  if (sx < 0 && sz > 0) return 1; // eastbound
  if (sx < 0 && sz < 0) return 2; // southbound
  return 3; // westbound
}

/** Does the right-turn slip road exist for a car approaching node (i,j) with heading d? */
export function slipExists(i: number, j: number, d: number): boolean {
  const rv = DIRV[(d + 1) % 4];
  const bv = DIRV[d];
  const sx = Math.sign(rv[0] - bv[0]);
  const sz = Math.sign(rv[1] - bv[1]);
  const bi = i + (sx > 0 ? 0 : -1);
  const bj = j + (sz > 0 ? 0 : -1);
  const ni = i + rv[0];
  const nj = j + rv[1];
  return blockOK(bi, bj) && nodeOK(ni, nj);
}

/* ------------------------------------------------------------------ traffic signals */
export const SIGNAL_CYCLE = 40;
/** 0 = green, 1 = amber, 2 = red */
export function signalState(t: number): { ns: number; ew: number } {
  const c = ((t % SIGNAL_CYCLE) + SIGNAL_CYCLE) % SIGNAL_CYCLE;
  const ns = c < 15 ? 0 : c < 17.5 ? 1 : 2;
  const ew = c >= 19 && c < 34 ? 0 : c >= 34 && c < 36.5 ? 1 : 2;
  return { ns, ew };
}

/* ------------------------------------------------------------------ west beach & ocean (the sunset edge of the map) */
/** the west avenue sidewalk ends at x = -BEACH_X0 and steps straight onto open sand */
export const BEACH_X0 = RING_IN + 6; // 419
export const WATER_Y = -0.5; // ocean surface height
const SLOPE_START = 560, SLOPE_LEN = 80, SLOPE_DEPTH = 1.3;
/** height of the sand / sea floor as a function of x only (flat to x = -560, then a gentle slope into the sea) */
export function sandH(x: number): number {
  const d = -x;
  if (d <= SLOPE_START) return 0;
  const u = Math.min(1, (d - SLOPE_START) / SLOPE_LEN);
  let h = -SLOPE_DEPTH * u * u * (3 - 2 * u);
  if (d > SLOPE_START + SLOPE_LEN) h -= (d - SLOPE_START - SLOPE_LEN) * 0.012;
  return Math.max(h, -3.2);
}
export const SHORE_X = -594; // where the sand meets the water (sandH = WATER_Y)
export const BEACH_DRIVE_X = -608; // cars / people may wade this far into the shallows
export const BEACH_HZ = RING_OUT - 4; // drivable beach spans z = -519 .. 519
/** wooden pier: a ramp at x = PIER.ramp0 .. PIER.deck0, a deck out over the water, and a wide T-head at the end */
export const PIER = { ramp0: -472, deck0: -480, end: -760, headEnd: -784, hw: 4.3, headHw: 8.6, y: 0.45 };
export function pierH(x: number, z: number): number {
  const az = Math.abs(z);
  if (x > PIER.ramp0 || x < PIER.headEnd) return 0;
  if (az > PIER.hw && !(x <= PIER.end && az <= PIER.headHw)) return 0;
  return PIER.y * Math.min(1, Math.max(0, (PIER.ramp0 - x) / (PIER.ramp0 - PIER.deck0)));
}

/* ------------------------------------------------------------------ EDENFALL GALLERIA (luxury avenue mall)
 * Block (2,2) = the south-east quadrant at the central junction. The mall faces NORTH onto the central east-west avenue
 * (z = 0), whose eastbound lanes run along the block's own kerb, so a right turn off the avenue enters the valet drive. */
export const MALL = {
  name: 'EDENFALL GALLERIA',
  bi: 2, bj: 2,
  cx: 100, // block centre (nodeX(2) + P / 2)
  cz: 100,
  x0: 28, x1: 172, // building footprint
  z0: 58, z1: 165, // front wall (avenue side) .. back wall
  // open atrium (inside the perimeter shop bands)
  ax0: 46, ax1: 154, az0: 74, az1: 149,
  fountain: { x: 100, z: 111.5, r: 8.5 },
  driveZ: 41, // valet drive centre-line (z)
  plazaZ0: 46, // front plaza between the valet drive and the front doors
  doors: [ // open glass entrance doorways in the front wall (width in metres, all >= 6 m)
    { x: 100, w: 14 }, { x: 60, w: 8 }, { x: 140, w: 8 },
  ],
};
/** inside the mall building, its entrance vestibules or the front plaza (used for the location read-out) */
export const inMall = (x: number, z: number) => x > MALL.x0 - 6 && x < MALL.x1 + 6 && z > MALL.plazaZ0 - 2 && z < MALL.z1 + 2;

/* ------------------------------------------------------------------ APEX MOTORS (luxury car dealership)
 * Block (1,1) = the north-west quadrant of the central junction. The glass showroom faces SOUTH onto the central east-west avenue (z = 0),
 * with a wide forecourt in front of it (the delivery bay lives there) and open sidewalk / lawn behind. */
export const DEALER = {
  name: 'APEX MOTORS',
  bi: 1, bj: 1,
  cx: -100, cz: -100, // block centre
  x0: -146, x1: -54, // showroom footprint
  zF: -62, zB: -108, // front glass wall (avenue side) .. back wall
  door: { x: -100, w: 16 }, // wide open entrance in the front wall
  bay: { x: -128, z: -36, yaw: Math.PI }, // delivery bay in the forecourt: cars are handed over here, nose towards the avenue
  desk: { x: -72, z: -76 }, // sales desk (the owner sits on its north side)
  pads: [{ x: -128, z: -92 }, { x: -100, z: -92 }, { x: -72, z: -92 }] as { x: number; z: number }[],
  padR: 3.9,
};
/** inside the showroom, its canopy or the forecourt (used for the location read-out) */
export const inDealer = (x: number, z: number) => x > DEALER.x0 - 6 && x < DEALER.x1 + 6 && z > DEALER.zB - 2 && z < DEALER.zF + 14;

/* ------------------------------------------------------------------ PALM GROVE VILLAS (25-villa luxury neighbourhood, NORTH of the city)
 * A tree-lined VILLA PARKWAY leaves the north end of Ave C (x = 0) straight through the fringe skyline and passes under the district
 * gateway into a walled, palm-lined residential neighbourhood: a spine road (x = 0), two east-west streets and a roundabout at the head
 * of the spine. 24 villas sit on four rows of six lots, the 25th ("Grand Estate") closes the spine. World: -z = North. */
export const VILLA_PRICE = 400;
export const VD = {
  name: 'PALM GROVE VILLAS',
  x0: -298, x1: 298, zN: -1108, zS: -527, // walled district
  gateZ: -534, // gateway arch over the parkway
  hw: 10, // parkway / spine half-width
  streetHW: 9, streetX: 262, // east-west residential streets (half-width, half-length)
  streets: [-650, -842], // street centre-lines (z)
  round: { x: 0, z: -975, r: 22 }, // roundabout at the head of the spine
  parkway: { z0: -RING_IN, z1: -RING_OUT }, // the stretch that crosses the fringe ring
};
/** is the point inside the walled villa district (or on the parkway leading to it)? */
export const inVillaDistrict = (x: number, z: number) => x > VD.x0 - 4 && x < VD.x1 + 4 && z > VD.zN - 4 && z < VD.zS + 6;

export interface VillaDef {
  id: number; // 1..25
  cx: number; // lot centre x
  zf: number; // z of the lot's street-side (front) edge
  dir: 1 | -1; // +1: the lot runs towards +z from its front edge, -1: towards -z
  hw: number; // lot half-width
  grand: boolean;
  pad: { x: number; z: number; hw: number; hd: number }; // driveway parking pad zone (axis aligned)
  gate: { x: number; z: number }; // pedestrian front gate
  marker: { x: number; z: number }; // roadside property marker
  spawn: { x: number; z: number; yaw: number }; // where the car appears when you spawn at the villa (on the pad, nose to the street)
}
const LOT_COLS = [-196, -124, -52, 52, 124, 196];
export const VILLAS: VillaDef[] = (() => {
  const out: VillaDef[] = [];
  const mk = (cx: number, zf: number, dir: 1 | -1, grand = false) => {
    const id = out.length + 1;
    const padX = cx - 17;
    out.push({
      id, cx, zf, dir, hw: grand ? 60 : 34, grand,
      pad: { x: padX, z: zf + dir * 10.5, hw: 6, hd: 14 },
      gate: { x: cx + 6.5, z: zf + dir * 3 },
      marker: { x: cx - 8.5, z: zf + dir * 1.5 },
      spawn: { x: padX, z: zf + dir * 11, yaw: dir > 0 ? 0 : Math.PI },
    });
  };
  const [s1, s2] = VD.streets;
  for (const cx of LOT_COLS) mk(cx, s1 + 12, 1); // #01-06  street 1, south side (faces north)
  for (const cx of LOT_COLS) mk(cx, s1 - 12, -1); // #07-12 street 1, north side (faces south)
  for (const cx of LOT_COLS) mk(cx, s2 + 12, 1); // #13-18 street 2, south side
  for (const cx of LOT_COLS) mk(cx, s2 - 12, -1); // #19-24 street 2, north side
  mk(0, VD.round.z - VD.round.r - 5, -1, true); // #25 the Grand Estate at the head of the spine
  return out;
})();

/* ------------------------------------------------------------------ EDENFALL FUEL (gas station on an avenue lot)
 * Block (3,2) = the south-east quadrant just east of the central junction's east arm; it faces NORTH onto the central avenue (z = 0). */
export const GAS = {
  name: 'EDENFALL FUEL',
  price: 20, seconds: 10,
  bi: 3, bj: 2,
  rect: { x0: 222, x1: 280, z0: 18, z1: 78 }, // lots touching this rectangle are cleared for the station
  forecourt: { x0: 222, x1: 288, z0: 13.5, z1: 80 },
  canopy: { x0: 233, x1: 275, z0: 21, z1: 47, y: 5.8 },
  islands: [245, 254, 263], // pump island centre x (islands run along z)
  islandZ: { z0: 29.5, z1: 38.5 },
  bays: [240, 249.5, 258.5, 268], // pump bay centre x (cars park nose-south / nose-north between the islands)
  bayZ: 34, bayHW: 2.7, bayHD: 7.5,
  store: { x0: 232, x1: 276, z0: 62, z1: 76, h: 4.4 },
  pylon: { x: 225, z: 17.5 },
};
export const inGasStation = (x: number, z: number) => x > GAS.forecourt.x0 - 2 && x < GAS.forecourt.x1 + 2 && z > GAS.forecourt.z0 - 3 && z < GAS.forecourt.z1;
