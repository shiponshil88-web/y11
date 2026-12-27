import { applySSS, GRASS_SSS } from './sss';
import { makePaint } from './matte';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  P, NODES, NBLK, W, MED_HW, LANE_O, RF, SLIP_W, CURB_H, RAMP_W, SETBACK, RING_IN, RING_OUT, MEDIAN_PIECES,
  nodeX, nodeZ, nodeOK, DIRV, approachForCorner, slipExists,
  BEACH_X0, BEACH_DRIVE_X, BEACH_HZ, PIER, sandH, pierH, MALL, DEALER, GAS, VD,
} from './config';
import { buildMall, type Mall } from './mall';
import { buildDealership, type Dealership } from './dealership';
import { buildVillas, type Villas } from './villas';
import { buildGasStation, type Gas } from './gasStation';
import { buildBeach, type Beach } from './beach';
import { buildCave, type Cave } from './cave';
import { buildDesert, type Desert } from './desertBuild';
import { desertSdFree, PW as DESERT_PW } from './desertCore';
import { buildBridge, type Bridge } from './bridge';
import { buildForest, type Forest } from './forest';
import type { RiverEnv } from './riverBuild';
import { TreeSystem, type TreeSpot } from './trees';
import { routeSdFree, routeGroundH, routeObstacles } from './route';
import { clamp, lerp, mulberry32, rr, rpick, type Rng } from './math';
import {
  type Pt, roundedRectPoly, roundedPolygon, arcPts, sdPoly, sdRoundBox, sdSegment, extrudeRamp, MarkBuilder,
} from './geom';
import {
  FACADE_VARIANTS, FACADE_TILE_H, FACADE_TILE_W, makeFacadeMaterial, makeSignMaterials, SIGNS, sidewalkTex,
  helipadTex,
} from './textures';
import { applyAsphalt } from './roadMat';
import { buildVolumetrics, type Volumetrics, type LampSpot, type BoardSpot } from './volumetrics';
import { glowTex, type MallMapData, type DealerMapData, type VillaMapData, type GasMapData } from './shared';
import { makeLedSet, WRAP_TILE_W, WRAP_H, type LedKind } from './billboards';

export interface Obstacle {
  minx: number; maxx: number; minz: number; maxz: number;
  sd: (x: number, z: number) => number;
  /** solid for cars only: the on-foot walker ignores it (hollow walkable villa shells are modelled by dedicated wall lists) */
  noWalk?: boolean;
}

export interface City {
  obstacles: Obstacle[];
  /** height of the drivable ground (road = 0, sidewalk / median = CURB_H, smooth bevel ramps between) */
  groundH: (x: number, z: number) => number;
  laneMat: THREE.MeshStandardMaterial;
  yellowMat: THREE.MeshStandardMaterial;
  facadeMats: THREE.MeshStandardMaterial[];
  signMats: THREE.MeshStandardMaterial[];
  neonMats: THREE.MeshStandardMaterial[];
  lampMat: THREE.MeshStandardMaterial;
  poolMat: THREE.MeshBasicMaterial;
  beaconMat: THREE.MeshStandardMaterial;
  padMat: THREE.MeshStandardMaterial;
  padLightMat: THREE.MeshStandardMaterial;
  setSignals: (ns: number, ew: number) => void;
  /** animates the LED billboards / wrap-around screens (t = seconds, neon = current night-glow level) */
  updateLed: (t: number, neon: number) => void;
  minimap: { blocks: Pt[][]; islands: Pt[][]; medians: Pt[][]; parks: boolean[]; slips: Pt[][]; beach: Beach['map']; mall: MallMapData; dealer: DealerMapData; villas: VillaMapData; gas: GasMapData };
  /** Edenfall Galleria luxury mall (day / night animation + map data) */
  mall: Mall;
  /** APEX MOTORS luxury car dealership (showroom, turntables, owner NPC, delivery bay) */
  dealer: Dealership;
  /** PALM GROVE VILLAS: the 25-villa luxury neighbourhood north of the city (ownership markers, driveway / gate zones) */
  villas: Villas;
  /** EDENFALL FUEL gas station (pump bays) */
  gas: Gas;
  /** west beach + ocean (animated water, sunset / moon reflections) */
  beach: Beach;
  /** Bonnie's Puh: the pink cave entrance on the beach + the underground mine */
  cave: Cave;
  /** additive light shafts (lamps / billboards / sunset) */
  volumetrics: Volumetrics;
  /** GULF DESERT HIGHWAY + SAND DUNES (streamed dune terrain, highway, lamps, signs, rest stop, vegetation) */
  desert: Desert;
  /** NATURE EXPANSION part 1: connector highway + suspension bridge (lamps / beacons) + pine forest highway (chevron sheeting) */
  nature: { update: (lamp: number, t: number, env?: RiverEnv) => void; bridge: Bridge; forest: Forest };
}

/* slip geometry shared with AI + markings */
export const RHO_I = RF + SLIP_W;
export const V1 = RF - Math.sqrt(RHO_I * RHO_I - RF * RF);

const toWorld = (nx: number, nz: number, sx: number, sz: number, u: number, v: number): Pt => [nx + sx * (W + u), nz + sz * (W + v)];

export function buildCity(scene: THREE.Scene, skyEnv: THREE.Texture): City {
  const rng: Rng = mulberry32(20240607);
  const root = new THREE.Group();
  scene.add(root);
  const obstacles: Obstacle[] = [];
  const facadeMats = FACADE_VARIANTS.map((_, i) => makeFacadeMaterial(i, skyEnv));
  const signMats = makeSignMaterials();
  const FN = facadeMats.length;

  const mk = (geos: THREE.BufferGeometry[], mat: THREE.Material, cast = false, receive = false, order = 0) => {
    if (!geos.length) return null;
    const g = mergeGeometries(geos, false);
    geos.forEach((x) => x.dispose());
    if (!g) return null;
    const m = new THREE.Mesh(g, mat);
    m.castShadow = cast;
    m.receiveShadow = receive;
    m.renderOrder = order;
    root.add(m);
    return m;
  };

  /* ------------------------------------------------------------------ road surface layers */
  const GROUND_X0 = -(BEACH_X0 + 10); // the open sand + ocean take over west of the west sidewalk
  const GROUND_X1 = 560; // (east of here the streamed desert terrain takes over)
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(GROUND_X1 - GROUND_X0, 9000), new THREE.MeshStandardMaterial({ color: 0x252b3a, roughness: 0.95 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set((GROUND_X1 + GROUND_X0) / 2, -0.05, 0);
  ground.receiveShadow = true;
  root.add(ground);

  // PBR asphalt (world-space): aggregate normal map, tyre-track roughness, damp night sheen + lamp reflections
  const roadSize = (RING_IN + 2) * 2;
  const roadMat = applyAsphalt(new THREE.MeshStandardMaterial(), { mode: 'city', lanes: [LANE_O[0], LANE_O[1], LANE_O[2]] });
  const road = new THREE.Mesh(new THREE.PlaneGeometry(roadSize, roadSize), roadMat);
  road.rotation.x = -Math.PI / 2;
  road.receiveShadow = true;
  root.add(road);

  /* ------------------------------------------------------------------ block slabs (filleted corners) */
  const sidewalkMat = new THREE.MeshStandardMaterial({ map: sidewalkTex(), roughness: 0.9 });
  const parkMat = new THREE.MeshStandardMaterial({ color: 0x1d3a2a, roughness: 1 });
  const medianMat = new THREE.MeshStandardMaterial({ color: 0x33423b, roughness: 0.95 });
  applySSS(parkMat, GRASS_SSS);
  applySSS(medianMat, { ...GRASS_SSS, strength: 0.4 });

  const HB = P / 2 - W; // block half-size
  const parkSet = new Set(['1,2', '2,1']);
  const slabGeos: THREE.BufferGeometry[] = [];
  const parkGeos: THREE.BufferGeometry[] = [];
  const blocks: Pt[][] = [];
  const parks: boolean[] = [];
  for (let bi = 0; bi < NBLK; bi++)
    for (let bj = 0; bj < NBLK; bj++) {
      const cx = nodeX(bi) + P / 2, cz = nodeZ(bj) + P / 2;
      const poly = roundedRectPoly(cx, cz, HB, HB, RF, 10);
      const isPark = parkSet.has(`${bi},${bj}`);
      (isPark ? parkGeos : slabGeos).push(extrudeRamp(poly, CURB_H, RAMP_W));
      blocks.push(poly);
      parks.push(isPark);
    }
  // fringe ring (slab with the whole road network cut out as a rounded hole)
  {
    // west side: only a narrow avenue sidewalk, which steps straight onto the open beach (no boulevard)
    const outer = roundedRectPoly((RING_OUT - BEACH_X0) / 2, 0, (RING_OUT + BEACH_X0) / 2, RING_OUT, 14, 6);
    const hole = roundedRectPoly(0, 0, RING_IN, RING_IN, RF, 12);
    slabGeos.push(extrudeRamp(outer, CURB_H, RAMP_W, [hole]));
    // invisible edge of the world (the only non-building collision): the far side of the fringe ring
    // (union of: the city box, the open beach down to the waterline, and the pier corridor / T-head)
    const EDGE = RING_OUT - 4;
    const bcx = (BEACH_DRIVE_X + -400) / 2, bhx = (-400 - BEACH_DRIVE_X) / 2;
    const pcx = (PIER.ramp0 + PIER.headEnd) / 2, phx = (PIER.ramp0 - PIER.headEnd) / 2 + 2;
    const hcx = (PIER.end + PIER.headEnd) / 2, hhx = Math.abs(PIER.end - PIER.headEnd) / 2 + 2;
    obstacles.push({
      minx: -1e9, maxx: 1e9, minz: -1e9, maxz: 1e9,
      sd: (x, z) => Math.max(
        -sdRoundBox(x, z, 0, 0, EDGE, EDGE, 14),
        -sdRoundBox(x, z, 0, (VD.zN + 1 - 510) / 2, VD.x1 - 1, (-510 - (VD.zN + 1)) / 2, 4), // the walled villa district north of the ring
        -sdRoundBox(x, z, bcx, 0, bhx, BEACH_HZ, 14),
        -sdRoundBox(x, z, pcx, 0, phx, PIER.hw + 0.6, 0),
        -sdRoundBox(x, z, hcx, 0, hhx, PIER.headHw + 0.6, 0),
        desertSdFree(x, z), // the east DESERT HIGHWAY corridor + the whole sand-dune box
        -routeSdFree(x, z), // the connector + suspension bridge deck and the pine forest highway (guardrail to guardrail)
      ),
    });
    for (const o of routeObstacles()) obstacles.push(o); // solid causeway walls + gantry posts
  }
  mk(slabGeos, sidewalkMat, false, true);
  mk(parkGeos, parkMat, false, true);

  /* ------------------------------------------------------------------ corner islands for right-turn slip roads */
  const islands: Pt[][] = [];
  const islandH: { minx: number; maxx: number; minz: number; maxz: number; poly: Pt[] }[] = [];
  const medianH: { minx: number; maxx: number; minz: number; maxz: number; ax: number; az: number; bx: number; bz: number }[] = [];
  const slips: Pt[][] = [];
  const islandGeos: THREE.BufferGeometry[] = [];
  const aA = Math.atan2(V1 - RF, -RF);
  const aB = Math.atan2(-RF, V1 - RF);
  const islandLocal: Pt[] = (() => {
    const verts: Pt[] = [[0, 0]];
    const radii: number[] = [1.6];
    const N = 16;
    for (let k = 0; k <= N; k++) {
      const a = aA + ((aB - aA) * k) / N;
      verts.push([RF + RHO_I * Math.cos(a), RF + RHO_I * Math.sin(a)]);
      radii.push(k === 0 || k === N ? 0.9 : 0);
    }
    return roundedPolygon(verts, radii, 5);
  })();

  /* corners that actually have a block */
  type Corner = { i: number; j: number; sx: number; sz: number };
  const corners: Corner[] = [];
  for (let i = 0; i < NODES; i++)
    for (let j = 0; j < NODES; j++)
      for (const sx of [1, -1])
        for (const sz of [1, -1]) {
          const bi = i + (sx > 0 ? 0 : -1), bj = j + (sz > 0 ? 0 : -1);
          if (bi >= 0 && bi < NBLK && bj >= 0 && bj < NBLK) corners.push({ i, j, sx, sz });
        }

  for (const c of corners) {
    const nx = nodeX(c.i), nz = nodeZ(c.j);
    const poly = islandLocal.map(([u, v]) => toWorld(nx, nz, c.sx, c.sz, u, v));
    islands.push(poly);
    islandGeos.push(extrudeRamp(poly, CURB_H, RAMP_W));
    let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
    for (const [x, z] of poly) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); minz = Math.min(minz, z); maxz = Math.max(maxz, z); }
    islandH.push({ minx, maxx, minz, maxz, poly });
    // slip centre-line (for the minimap)
    const arc = arcPts(RF, RF, RF + SLIP_W / 2, Math.PI, Math.PI * 1.5, 14).map(([u, v]) => toWorld(nx, nz, c.sx, c.sz, u, v));
    slips.push(arc);
  }
  mk(islandGeos, sidewalkMat, false, true);

  /* ------------------------------------------------------------------ medians with U-turn gaps + overhead avenue streetlamps */
  const medianGeos: THREE.BufferGeometry[] = [];
  const medians: Pt[][] = [];
  const poleGeos: THREE.BufferGeometry[] = [];
  const headGeos: THREE.BufferGeometry[] = [];
  const poolGeos: THREE.BufferGeometry[] = [];
  const boxG = (w: number, h: number, d: number, x: number, y: number, z: number) => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(x, y, z);
    return g;
  };
  const LAMP_A = [[42, 72], [128, 158]];
  const lampSpots: LampSpot[] = [];
  const boardSpots: BoardSpot[] = [];

  for (let i = 0; i < NODES; i++)
    for (let j = 0; j < NODES; j++)
      for (const axis of [0, 1]) {
        // axis 0 = north-south avenue segment (i, j)->(i, j+1); axis 1 = east-west segment (i, j)->(i+1, j)
        if (!nodeOK(axis === 0 ? i : i + 1, axis === 0 ? j + 1 : j)) continue;
        const nx = nodeX(i), nz = nodeZ(j);
        const e: [number, number] = axis === 0 ? [0, 1] : [1, 0];
        MEDIAN_PIECES.forEach(([a0, a1], pi) => {
          const x0 = nx + e[0] * a0, z0 = nz + e[1] * a0, x1 = nx + e[0] * a1, z1 = nz + e[1] * a1;
          const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
          const hx = axis === 0 ? MED_HW : (a1 - a0) / 2, hz = axis === 0 ? (a1 - a0) / 2 : MED_HW;
          const poly = roundedRectPoly(mx, mz, hx, hz, MED_HW - 0.01, 6);
          medians.push(poly);
          const g = extrudeRamp(poly, CURB_H, RAMP_W);
          medianGeos.push(g);
          // capsule spine (only used for the drivable ground height; medians are not collidable)
          const sx0 = nx + e[0] * (a0 + MED_HW), sz0 = nz + e[1] * (a0 + MED_HW);
          const sx1 = nx + e[0] * (a1 - MED_HW), sz1 = nz + e[1] * (a1 - MED_HW);
          medianH.push({
            minx: Math.min(x0, x1) - MED_HW, maxx: Math.max(x0, x1) + MED_HW,
            minz: Math.min(z0, z1) - MED_HW, maxz: Math.max(z0, z1) + MED_HW,
            ax: sx0, az: sz0, bx: sx1, bz: sz1,
          });
          // double-arm streetlamps on the median
          for (const a of LAMP_A[pi]) {
            const px = nx + e[0] * a, pz = nz + e[1] * a;
            const pole = new THREE.CylinderGeometry(0.14, 0.2, 10.2, 8);
            pole.translate(px, 5.1, pz);
            poleGeos.push(pole);
            for (const s of [-1, 1]) {
              const ax = axis === 0 ? s * 2.6 : 0, az = axis === 0 ? 0 : s * 2.6;
              poleGeos.push(boxG(axis === 0 ? 5.4 : 0.16, 0.16, axis === 0 ? 0.16 : 5.4, px + ax, 10.1, pz + az));
              const hx2 = axis === 0 ? s * 5.0 : 0, hz2 = axis === 0 ? 0 : s * 5.0;
              headGeos.push(boxG(axis === 0 ? 1.5 : 0.6, 0.2, axis === 0 ? 0.6 : 1.5, px + hx2, 9.95, pz + hz2));
              lampSpots.push({ x: px + hx2, y: 9.85, z: pz + hz2 });
              const pool = new THREE.PlaneGeometry(17, 17);
              pool.rotateX(-Math.PI / 2);
              pool.translate(px + (axis === 0 ? s * 6.2 : 0), 0.09, pz + (axis === 0 ? 0 : s * 6.2));
              poolGeos.push(pool);
            }
          }
        });
      }
  mk(medianGeos, medianMat, false, true);

  // (building crown neon only - no light strips anywhere near the walkways)
  const neonColors = [0xff2bd6, 0x22d3ee, 0xfbbf24, 0xa3e635];
  const neonMats = neonColors.map((c) => new THREE.MeshStandardMaterial({ color: 0x000000, emissive: c, emissiveIntensity: 0.3 }));

  const poleMat = new THREE.MeshStandardMaterial({ color: 0x2a303d, roughness: 0.7, metalness: 0.4 });
  const lampMat = new THREE.MeshStandardMaterial({ color: 0x222831, emissive: 0xffa94d, emissiveIntensity: 0.1 });
  const poolMat = new THREE.MeshBasicMaterial({
    map: glowTex, color: 0xffb35c, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
  });
  mk(poleGeos, poleMat, true);
  mk(headGeos, lampMat);
  mk(poolGeos, poolMat, false, false, 5);

  /* ------------------------------------------------------------------ road markings (right-hand traffic) */
  const white = new MarkBuilder(0.07);
  const yellow = new MarkBuilder(0.075);
  const armPt = (nx: number, nz: number, e: [number, number], a: number, lat: number): Pt => [
    nx + e[0] * a + e[1] * lat,
    nz + e[1] * a - e[0] * lat,
  ];
  const rectAL = (mb: MarkBuilder, nx: number, nz: number, e: [number, number], a0: number, a1: number, l0: number, l1: number) =>
    mb.quad(armPt(nx, nz, e, a0, l0), armPt(nx, nz, e, a1, l0), armPt(nx, nz, e, a1, l1), armPt(nx, nz, e, a0, l1));

  const arrow = (kind: 'S' | 'R', px: number, pz: number, hx: number, hz: number) => {
    const rx = -hz, rz = hx;
    const Pp = (x: number, y: number): Pt => [px + rx * x + hx * y, pz + rz * x + hz * y];
    const rect = (x0: number, x1: number, y0: number, y1: number) => white.quad(Pp(x0, y0), Pp(x1, y0), Pp(x1, y1), Pp(x0, y1));
    const tri = (a: Pt, b: Pt, c: Pt) => white.tri(a[0], a[1], b[0], b[1], c[0], c[1]);
    if (kind === 'S') {
      rect(-0.2, 0.2, -2.1, 0.7);
      tri(Pp(-0.75, 0.7), Pp(0.75, 0.7), Pp(0, 2.3));
    } else {
      rect(-0.2, 0.2, -2.1, 0.5);
      rect(-0.2, 1.0, 0.1, 0.5);
      tri(Pp(0.9, -0.4), Pp(0.9, 1.0), Pp(1.95, 0.3));
    }
  };

  for (let i = 0; i < NODES; i++)
    for (let j = 0; j < NODES; j++) {
      const nx = nodeX(i), nz = nodeZ(j);
      // --- full segments (south and east neighbours)
      for (const axis of [0, 1]) {
        if (!nodeOK(axis === 0 ? i : i + 1, axis === 0 ? j + 1 : j)) continue;
        const e: [number, number] = axis === 0 ? [0, 1] : [1, 0];
        for (const s of [-1, 1]) {
          for (const l0 of [5.6, 9.2])
            for (let a = 24; a + 3 <= 176; a += 9) rectAL(white, nx, nz, e, a, a + 3, s * l0 - 0.075, s * l0 + 0.075); // white dashed lane dividers
          rectAL(white, nx, nz, e, RF + W, P - RF - W, s * 12.55 - 0.075, s * 12.55 + 0.075); // solid white edge lines
          for (const [m0, m1] of MEDIAN_PIECES) rectAL(yellow, nx, nz, e, m0, m1, s * 2.35 - 0.08, s * 2.35 + 0.08); // yellow on the driver's LEFT, next to the median
        }
      }
      // --- arms: crosswalk, stop lines, turn arrows
      DIRV.forEach((ev, d) => {
        if (!nodeOK(i + ev[0], j + ev[1])) return;
        const e: [number, number] = [ev[0], ev[1]];
        for (let lat = -11.9; lat <= 12; lat += 1.2) rectAL(white, nx, nz, e, 14, 18.5, lat - 0.3, lat + 0.3);
        rectAL(white, nx, nz, e, 19.6, 20.4, 2.3, 12.6);
        const h = DIRV[(d + 2) % 4];
        const hd = (d + 2) % 4;
        const hasSlip = slipExists(i, j, hd);
        for (const a of [66, 100]) {
          for (let k = 0; k < 3; k++) {
            const [px, pz] = armPt(nx, nz, e, a, LANE_O[k]);
            arrow(k === 2 && hasSlip ? 'R' : 'S', px, pz, h[0], h[1]);
          }
        }
      });
    }

  // slip-road markings
  for (const c of corners) {
    const nx = nodeX(c.i), nz = nodeZ(c.j);
    const tw = (u: number, v: number) => toWorld(nx, nz, c.sx, c.sz, u, v);
    const arcLine = (rho: number, a0: number, a1: number, n: number) =>
      arcPts(RF, RF, rho, a0, a1, n).map(([u, v]) => tw(u, v));
    // outer edge (continues the straight edge line around the corner)
    white.ribbon(arcLine(RF + 0.45, Math.PI, Math.PI * 1.5, 22), 0.15);
    // island side: solid
    white.ribbon(arcLine(RHO_I - 0.4, aA + Math.PI * 2, aB + Math.PI * 2, 14), 0.15);
    // diverge / merge: dashed
    for (const [a0, a1] of [[Math.PI, aA + Math.PI * 2], [aB + Math.PI * 2, Math.PI * 1.5]] as [number, number][]) {
      const len = (a1 - a0) * RHO_I;
      const n = Math.max(2, Math.round(len / 3));
      for (let k = 0; k < n; k += 2) {
        const t0 = a0 + ((a1 - a0) * k) / n, t1 = a0 + ((a1 - a0) * (k + 1)) / n;
        white.ribbon(arcLine(RHO_I, t0, t1, 2), 0.15);
      }
    }
    // right-turn arrow on the slip lane
    const th = Math.PI * 1.25, rho = RF + SLIP_W / 2;
    const [px, pz] = tw(RF + rho * Math.cos(th), RF + rho * Math.sin(th));
    const fwd = c.sx * c.sz > 0 ? 1 : -1;
    const tx = c.sx * -Math.sin(th) * fwd, tz = c.sz * Math.cos(th) * fwd;
    const tl = Math.hypot(tx, tz);
    arrow('S', px, pz, tx / tl, tz / tl);
  }

  const paint = (color: number) => makePaint(new THREE.MeshStandardMaterial({
    color, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6,
  }));
  const laneMat = paint(0xd6d8dc);
  const yellowMat = paint(0xf5c518);
  const wm = new THREE.Mesh(white.build(), laneMat);
  wm.renderOrder = 3;
  wm.receiveShadow = true;
  wm.frustumCulled = false;
  const ym = new THREE.Mesh(yellow.build(), yellowMat);
  ym.renderOrder = 3;
  ym.receiveShadow = true;
  ym.frustumCulled = false;
  root.add(wm, ym);

  /* ------------------------------------------------------------------ traffic signals */
  const lensMats = [0, 1].map(() =>
    [0x22ff66, 0xffb020, 0xff2030].map((c) => new THREE.MeshStandardMaterial({ color: 0x000000, emissive: c, emissiveIntensity: 0.1 }))
  );
  const lensGeos: THREE.BufferGeometry[][][] = [0, 1].map(() => [[], [], []]);
  const sigBodyGeos: THREE.BufferGeometry[] = [];
  for (const c of corners) {
    const nx = nodeX(c.i), nz = nodeZ(c.j);
    const hd = approachForCorner(c.sx, c.sz);
    const e = DIRV[(hd + 2) % 4]; // faces the oncoming traffic
    const [px, pz] = toWorld(nx, nz, c.sx, c.sz, 1.4, 1.4);
    const pole = new THREE.CylinderGeometry(0.1, 0.14, 5.4, 8);
    pole.translate(px, 2.7, pz);
    sigBodyGeos.push(pole);
    const alongX = Math.abs(e[0]) === 1;
    sigBodyGeos.push(boxG(alongX ? 0.45 : 0.55, 1.6, alongX ? 0.55 : 0.45, px, 5.3, pz));
    const axis = hd % 2;
    [5.8, 5.3, 4.8].forEach((y, k) => {
      const col = k === 0 ? 2 : k === 1 ? 1 : 0; // red top, amber, green
      const g = boxG(alongX ? 0.08 : 0.32, 0.32, alongX ? 0.32 : 0.08, px + e[0] * 0.26, y, pz + e[1] * 0.26);
      lensGeos[axis][col].push(g);
    });
  }
  mk(sigBodyGeos, poleMat, true);
  lensGeos.forEach((a, axis) => a.forEach((g, col) => mk(g, lensMats[axis][col])));
  const setSignals = (ns: number, ew: number) => {
    [ns, ew].forEach((st, axis) => {
      for (let k = 0; k < 3; k++) lensMats[axis][k].emissiveIntensity = k === st ? 4.5 : 0.04;
    });
  };

  /* ------------------------------------------------------------------ skyscraper metropolis */
  const facadeGeos: THREE.BufferGeometry[][] = facadeMats.map(() => []);
  const roofGeos: THREE.BufferGeometry[] = [];
  const spireGeos: THREE.BufferGeometry[] = [];
  const beaconGeos: THREE.BufferGeometry[] = [];
  const padGeos: THREE.BufferGeometry[] = [];
  const padLightGeos: THREE.BufferGeometry[] = [];
  const crownNeon: THREE.BufferGeometry[][] = [[], [], [], []];
  const signGeos: THREE.BufferGeometry[][] = signMats.map(() => []);

  const seedAttr = (g: THREE.BufferGeometry, x: number, z: number) => {
    const v = Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1;
    g.setAttribute('aSeed', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(v), 1));
  };
  const winBox = (w: number, h: number, d: number, x: number, y0: number, z: number, mi: number) => {
    const g = new THREE.BoxGeometry(w, h, d);
    const uv = g.attributes.uv as THREE.BufferAttribute;
    const ou = Math.floor(rng() * 8) / 8, ov = Math.floor(rng() * 8) / 8;
    for (let k = 0; k < 24; k++) {
      const f = Math.floor(k / 4);
      if (f === 2 || f === 3) { uv.setXY(k, 0.01, 0.01); continue; }
      const eu = f < 2 ? d : w;
      uv.setXY(k, (uv.getX(k) * eu) / FACADE_TILE_W + ou, (uv.getY(k) * h) / FACADE_TILE_H + ov);
    }
    g.translate(x, y0 + h / 2, z);
    seedAttr(g, x, z);
    facadeGeos[mi].push(g);
  };
  const winCyl = (r: number, h: number, x: number, y0: number, z: number, mi: number) => {
    const seg = 16;
    const g = new THREE.CylinderGeometry(r, r, h, seg, 1);
    const uv = g.attributes.uv as THREE.BufferAttribute;
    const ou = Math.floor(rng() * 8) / 8, ov = Math.floor(rng() * 8) / 8;
    const side = (seg + 1) * 2;
    for (let k = 0; k < uv.count; k++) {
      if (k >= side) { uv.setXY(k, 0.01, 0.01); continue; }
      uv.setXY(k, (uv.getX(k) * (Math.PI * 2 * r)) / FACADE_TILE_W + ou, (uv.getY(k) * h) / FACADE_TILE_H + ov);
    }
    g.translate(x, y0 + h / 2, z);
    seedAttr(g, x, z);
    facadeGeos[mi].push(g);
  };

  const addSign = (cx: number, cz: number, w: number, d: number, y0: number, y1: number) => {
    if (y1 - y0 < 6) return;
    const face = Math.floor(rng() * 4);
    const horiz = face % 2 === 0 ? w : d;
    const sw = Math.min(rr(rng, 9, 17), horiz - 2);
    if (sw < 5) return;
    const sh = sw * rr(rng, 0.26, 0.32);
    const y = rr(rng, y0 + sh / 2 + 0.5, Math.max(y0 + sh / 2 + 0.6, y1 - sh / 2 - 0.5));
    const room = Math.max(0, (horiz - sw) / 2 - 0.5);
    const off = rr(rng, -room, room);
    const g = new THREE.PlaneGeometry(sw, sh);
    const si = Math.floor(rng() * signMats.length);
    if (face === 0) g.translate(cx + off, y, cz + d / 2 + 0.12);
    else if (face === 1) { g.rotateY(Math.PI / 2); g.translate(cx + w / 2 + 0.12, y, cz + off); }
    else if (face === 2) { g.rotateY(Math.PI); g.translate(cx + off, y, cz - d / 2 - 0.12); }
    else { g.rotateY(-Math.PI / 2); g.translate(cx - w / 2 - 0.12, y, cz + off); }
    signGeos[si].push(g);
  };

  const neonBand = (cx: number, cz: number, w: number, d: number, y: number, ci: number) => {
    const t = 0.45;
    crownNeon[ci].push(
      boxG(w + 0.5, t, 0.3, cx, y, cz + d / 2 + 0.1),
      boxG(w + 0.5, t, 0.3, cx, y, cz - d / 2 - 0.1),
      boxG(0.3, t, d + 0.5, cx + w / 2 + 0.1, y, cz),
      boxG(0.3, t, d + 0.5, cx - w / 2 - 0.1, y, cz)
    );
  };

  const roofTop = (cx: number, cz: number, rw: number, rd: number, y: number, tall: boolean) => {
    const roll = rng();
    const minD = Math.min(rw, rd);
    let heli = false;
    if (roll < 0.3 && minD > 16) {
      heli = true;
      const r = Math.min(minD * 0.36, 9);
      const pad = new THREE.CircleGeometry(r, 28);
      pad.rotateX(-Math.PI / 2);
      pad.translate(cx, y + 0.15, cz);
      padGeos.push(pad);
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2;
        padLightGeos.push(boxG(0.45, 0.35, 0.45, cx + Math.cos(a) * r * 0.98, y + 0.3, cz + Math.sin(a) * r * 0.98));
      }
    } else if (roll < 0.68) {
      const sh = tall ? rr(rng, 22, 70) : rr(rng, 8, 22);
      spireGeos.push(boxG(0.7, sh, 0.7, cx, y + sh / 2, cz));
      spireGeos.push(boxG(2.4, 0.3, 0.3, cx, y + sh * 0.65, cz));
      beaconGeos.push(boxG(1.0, 1.0, 1.0, cx, y + sh + 0.4, cz));
    }
    const nm = heli ? 1 : 3;
    for (let k = 0; k < nm; k++) {
      const bw = rr(rng, 2.5, Math.min(7, rw * 0.3)), bd = rr(rng, 2.5, Math.min(7, rd * 0.3)), bh = rr(rng, 1.8, 4.5);
      const px = cx + rr(rng, -rw / 2 + bw, rw / 2 - bw) * 0.9, pz = cz + rr(rng, -rd / 2 + bd, rd / 2 - bd) * 0.9;
      if (heli && Math.hypot(px - cx, pz - cz) < Math.min(minD * 0.36, 9) + 3) continue;
      roofGeos.push(boxG(bw, bh, bd, px, y + bh / 2, pz));
    }
  };

  /* ------------------------------------------------------------------ Times Square / Shibuya LED screens */
  const led = makeLedSet();
  const ledGeos: THREE.BufferGeometry[][] = led.all.map(() => []);
  const ledFrameGeos: THREE.BufferGeometry[] = [];
  const ledPick = (kind: LedKind) => rpick(rng, led.byKind[kind]);

  /** a flat LED panel on one wall face (0 = +z, 1 = +x, 2 = -z, 3 = -x) with a dark steel frame behind it */
  const ledPanel = (cx: number, cz: number, w: number, d: number, face: number, along: number, y: number, bw: number, bh: number, mi: number) => {
    const off = 0.9;
    const g = new THREE.PlaneGeometry(bw, bh);
    if (face === 0) { g.translate(cx + along, y, cz + d / 2 + off); ledFrameGeos.push(boxG(bw + 1.2, bh + 1.2, 0.8, cx + along, y, cz + d / 2 + off - 0.45)); }
    else if (face === 1) { g.rotateY(Math.PI / 2); g.translate(cx + w / 2 + off, y, cz + along); ledFrameGeos.push(boxG(0.8, bh + 1.2, bw + 1.2, cx + w / 2 + off - 0.45, y, cz + along)); }
    else if (face === 2) { g.rotateY(Math.PI); g.translate(cx + along, y, cz - d / 2 - off); ledFrameGeos.push(boxG(bw + 1.2, bh + 1.2, 0.8, cx + along, y, cz - d / 2 - off + 0.45)); }
    else { g.rotateY(-Math.PI / 2); g.translate(cx - w / 2 - off, y, cz + along); ledFrameGeos.push(boxG(0.8, bh + 1.2, bw + 1.2, cx - w / 2 - off + 0.45, y, cz + along)); }
    ledGeos[mi].push(g);
    // light spilling from the lower screens down to the street
    if (y - bh / 2 < 26) {
      const nx = face === 1 ? 1 : face === 3 ? -1 : 0, nz = face === 0 ? 1 : face === 2 ? -1 : 0;
      const half = nx ? w / 2 : d / 2;
      boardSpots.push({ x: cx + (nx ? nx * (half + off + 0.3) : along), y: y - bh / 2, z: cz + (nz ? nz * (half + off + 0.3) : along), nx, nz, w: bw });
    }
  };

  /** scrolling ticker screen wrapped round all four sides of a tower */
  const ledWrap = (cx: number, cz: number, w: number, d: number, y: number) => {
    const mi = ledPick('wrap'), off = 0.35;
    for (let face = 0; face < 4; face++) {
      const fw = (face % 2 === 0 ? w : d) + 1.0;
      const g = new THREE.PlaneGeometry(fw, WRAP_H);
      const uv = g.attributes.uv as THREE.BufferAttribute;
      const u0 = rng();
      for (let k = 0; k < uv.count; k++) uv.setX(k, uv.getX(k) * (fw / WRAP_TILE_W) + u0);
      if (face === 0) g.translate(cx, y, cz + d / 2 + off);
      else if (face === 1) { g.rotateY(Math.PI / 2); g.translate(cx + w / 2 + off, y, cz); }
      else if (face === 2) { g.rotateY(Math.PI); g.translate(cx, y, cz - d / 2 - off); }
      else { g.rotateY(-Math.PI / 2); g.translate(cx - w / 2 - off, y, cz); }
      ledGeos[mi].push(g);
    }
    ledFrameGeos.push(boxG(w + 0.7, 0.5, d + 0.7, cx, y + WRAP_H / 2 + 0.25, cz), boxG(w + 0.7, 0.5, d + 0.7, cx, y - WRAP_H / 2 - 0.25, cz));
  };

  /** huge double-sided billboard standing on the roof, angled towards the junction (sx, sz) */
  const ledRoofBoard = (cx: number, cz: number, w: number, d: number, H: number, sx: number, sz: number) => {
    const bw = Math.min(Math.min(w, d) * 0.85, 34), bh = bw * 0.5;
    if (bw < 12) return;
    const px = cx + sx * Math.max(0, w / 2 - bw * 0.3), pz = cz + sz * Math.max(0, d / 2 - bw * 0.3);
    const th = Math.atan2(sx, sz), nx = Math.sin(th), nz = Math.cos(th), y = H + 7 + bh / 2;
    const fr = new THREE.BoxGeometry(bw + 1.4, bh + 1.4, 0.9); fr.rotateY(th); fr.translate(px, y, pz); ledFrameGeos.push(fr);
    for (const s of [-1, 1]) {
      const leg = new THREE.BoxGeometry(1.1, 8, 1.1); leg.translate(px + nz * bw * 0.32 * s, H + 3.5, pz - nx * bw * 0.32 * s); ledFrameGeos.push(leg);
    }
    for (const s of [1, -1]) {
      const g = new THREE.PlaneGeometry(bw, bh);
      g.rotateY(th + (s > 0 ? 0 : Math.PI)); g.translate(px + nx * 0.55 * s, y, pz + nz * 0.55 * s);
      ledGeos[ledPick('wide')].push(g);
    }
  };

  /** the full Times Square treatment for a corner tower facing the junction at (sx, sz) */
  const ledFacade = (cx: number, cz: number, w: number, d: number, H: number, sx: number, sz: number) => {
    const fx = sx > 0 ? 1 : 3, fz = sz > 0 ? 0 : 2;
    ledWrap(cx, cz, w, d, 7.5); // street-level ticker
    if (H > 70) ledWrap(cx, cz, w, d, H * 0.64 + 4); // upper ticker
    const zoneTop = H * 0.6;
    // east/west face: giant landscape screens stacked towards the junction end
    const bwA = Math.min(d * 0.9, 40), bhA = bwA * 0.5;
    if (bwA >= 12) {
      const along = sz * Math.max(0, d / 2 - bwA / 2 - 1);
      let y = 15 + bhA / 2;
      for (let k = 0; k < 2 && y + bhA / 2 < zoneTop; k++) {
        ledPanel(cx, cz, w, d, fx, along, y, bwA, bhA, ledPick('wide'));
        y += bhA + 1.8;
      }
    }
    // north/south face: Shibuya-style vertical banners side by side
    const bwT = Math.min(w * 0.3, 13), bhT = Math.min(bwT * 3, zoneTop - 15);
    if (bwT >= 6 && bhT >= bwT * 1.4) {
      const a0 = sx * Math.max(0, w / 2 - bwT / 2 - 1);
      const n = w > bwT * 3.4 ? 2 : 1;
      for (let k = 0; k < n; k++) ledPanel(cx, cz, w, d, fz, a0 - sx * k * (bwT + 2.4), 15 + bhT / 2, bwT, bhT, ledPick('tall'));
    }
    ledRoofBoard(cx, cz, w, d, H, sx, sz);
  };

  function makeBuilding(cx: number, cz: number, w: number, d: number, H: number, ledDir?: { sx: number; sz: number }) {
    const mi = Math.floor(rng() * FN);
    const mp = rng() < 0.5 ? mi : Math.floor(rng() * FN);
    const podH = !ledDir && H > 70 ? rr(rng, 9, 20) : 0;
    if (podH) {
      winBox(w, podH, d, cx, 0, cz, mp);
      addSign(cx, cz, w, d, 4, podH - 1.5);
      if (rng() < 0.5) addSign(cx, cz, w, d, 4, podH - 1.5);
      neonBand(cx, cz, w, d, podH + 0.2, Math.floor(rng() * 4));
    }
    const tw = podH ? w * rr(rng, 0.55, 0.85) : w;
    const td = podH ? d * rr(rng, 0.55, 0.85) : d;
    const ox = podH ? rr(rng, -(w - tw) / 2, (w - tw) / 2) : 0;
    const oz = podH ? rr(rng, -(d - td) / 2, (d - td) / 2) : 0;
    const tx = cx + ox, tz = cz + oz;
    const y0 = podH;
    const hS = H - y0;
    const style = rng();
    const tall = H > 120;
    const ci = Math.floor(rng() * 4);
    let cylR = 0; // >0 -> round tower sitting directly on the ground

    if (ledDir) {
      // corner landmark: plain full-footprint tower, covered in LED screens
      winBox(w, H, d, cx, 0, cz, mi);
      neonBand(cx, cz, w, d, H + 0.2, ci);
      neonBand(cx, cz, w, d, H * 0.64 - 1, (ci + 2) % 4);
      roofTop(cx, cz, w * 0.8, d * 0.8, H, true);
      ledFacade(cx, cz, w, d, H, ledDir.sx, ledDir.sz);
    } else if (H <= 70) {
      // low / mid-rise block with a setback roof
      winBox(w, H, d, cx, 0, cz, mi);
      if (H > 30) winBox(w * 0.7, H * 0.22, d * 0.7, cx, H, cz, mp);
      const top = H > 30 ? H * 1.22 : H;
      roofTop(cx, cz, w * 0.7, d * 0.7, top, false);
      addSign(cx, cz, w, d, 5, Math.min(H - 2, 40));
      if (rng() < 0.5) addSign(cx, cz, w, d, 5, Math.min(H - 2, 40));
      neonBand(cx, cz, w, d, H + 0.2, ci);
    } else if (style < 0.32) {
      // slab tower with crown
      winBox(tw, hS * 0.9, td, tx, y0, tz, mi);
      winBox(tw * 0.78, hS * 0.1, td * 0.78, tx, y0 + hS * 0.9, tz, mi);
      neonBand(tx, tz, tw, td, y0 + hS * 0.9, ci);
      roofTop(tx, tz, tw * 0.78, td * 0.78, H, tall);
      if (rng() < 0.55) addSign(tx, tz, tw, td, y0 + 4, y0 + hS * 0.45);
      if (tall && rng() < 0.6) {
        const sx = rng() < 0.5 ? 1 : -1, sz = rng() < 0.5 ? 1 : -1;
        crownNeon[ci].push(boxG(0.4, hS * 0.7, 0.4, tx + (sx * tw) / 2, y0 + hS * 0.45, tz + (sz * td) / 2));
      }
    } else if (style < 0.55) {
      // stepped tower
      const fr = [0.5, 0.3, 0.2], wf = [1, 0.78, 0.56];
      let y = y0;
      fr.forEach((f, k) => {
        winBox(tw * wf[k], hS * f, td * wf[k], tx, y, tz, mi);
        if (k < 2) neonBand(tx, tz, tw * wf[k], td * wf[k], y + hS * f, (ci + k) % 4);
        y += hS * f;
      });
      roofTop(tx, tz, tw * 0.56, td * 0.56, H, tall);
      if (rng() < 0.5) addSign(tx, tz, tw, td, y0 + 4, y0 + hS * 0.4);
    } else if (style < 0.72) {
      // cylindrical tower
      const r = Math.min(tw, td) / 2;
      if (!podH) cylR = r;
      winCyl(r, hS * 0.9, tx, y0, tz, mi);
      winCyl(r * 0.8, hS * 0.1, tx, y0 + hS * 0.9, tz, mi);
      const ring = new THREE.CylinderGeometry(r + 0.2, r + 0.2, 0.6, 16);
      ring.translate(tx, y0 + hS * 0.9, tz);
      crownNeon[ci].push(ring);
      roofTop(tx, tz, r * 1.4, r * 1.4, H, tall);
    } else if (style < 0.87 && tw > 22) {
      // twin towers + sky bridge
      const gap = tw * 0.12, ww = (tw - gap) / 2;
      winBox(ww, hS, td, tx - (ww + gap) / 2, y0, tz, mi);
      winBox(ww, hS * 0.84, td, tx + (ww + gap) / 2, y0, tz, mi);
      winBox(gap + 0.4, 4.5, td * 0.5, tx, y0 + hS * 0.55, tz, mp);
      roofTop(tx - (ww + gap) / 2, tz, ww, td, H, tall);
      roofTop(tx + (ww + gap) / 2, tz, ww, td, y0 + hS * 0.84, false);
      if (rng() < 0.5) addSign(tx, tz, tw, td, y0 + 4, y0 + hS * 0.4);
    } else {
      // plain tower with big flat roof
      winBox(tw, hS, td, tx, y0, tz, mi);
      neonBand(tx, tz, tw, td, H - 0.5, ci);
      roofTop(tx, tz, tw, td, H, tall);
      if (rng() < 0.6) addSign(tx, tz, tw, td, y0 + 4, y0 + hS * 0.5);
    }

    // solid collision lives ONLY on the skyscraper walls (the ground-level footprint of the building)
    if (cylR) {
      obstacles.push({ minx: tx - cylR, maxx: tx + cylR, minz: tz - cylR, maxz: tz + cylR, sd: (x, z) => Math.hypot(x - tx, z - tz) - cylR });
    } else {
      obstacles.push({
        minx: cx - w / 2, maxx: cx + w / 2, minz: cz - d / 2, maxz: cz + d / 2,
        sd: (x, z) => sdRoundBox(x, z, cx, cz, w / 2, d / 2, 0),
      });
    }
  }

  const heightAt = (x: number, z: number) => {
    const d = Math.hypot(x, z);
    const base = clamp(1 - d / 560, 0, 1);
    let H = lerp(42, 310, Math.pow(base, 1.25)) * rr(rng, 0.65, 1.3);
    if (rng() < 0.1) H *= 1.35;
    if (d < 260) H *= 1.2;
    return Math.max(24, H);
  };

  // city trees: instanced fractal broadleaf (+ a few pines); spots are collected here and instanced once at the end
  const treeSpots: (TreeSpot & { dispose: () => void })[] = [];
  const tree = (x: number, z: number, s: number) => {
    const h = (Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1, f = Math.abs(h);
    treeSpots.push({ x, y: 0, z, s: s * 0.85, w: 0.9 + 0.2 * f, yaw: f * 6.283, tint: Math.abs((Math.sin(x * 3.7 - z * 5.1) * 9137.3) % 1), species: f < 0.22 ? 'pine' : 'broadleaf', dispose() {} });
  };

  /* Edenfall Galleria plot: the block is generated exactly as before (so the random sequence - and therefore every OTHER
   * building in the city - is unchanged) and then its towers are thrown away and replaced by the mall. */
  const ghostSnap = () => {
    const lists: THREE.BufferGeometry[][] = [
      ...facadeGeos, roofGeos, spireGeos, beaconGeos, padGeos, padLightGeos, ...crownNeon, ...signGeos, treeSpots as unknown as THREE.BufferGeometry[], ...ledGeos, ledFrameGeos,
    ];
    const lens = lists.map((l) => l.length), obsLen = obstacles.length;
    return () => {
      lists.forEach((l, i) => l.splice(lens[i]).forEach((g) => g.dispose()));
      obstacles.length = obsLen;
    };
  };

  /* core blocks */
  const gasLots: [number, number, number, number][] = [];
  for (let bi = 0; bi < NBLK; bi++)
    for (let bj = 0; bj < NBLK; bj++) {
      const cx = nodeX(bi) + P / 2, cz = nodeZ(bj) + P / 2;
      const dropBlock = (bi === MALL.bi && bj === MALL.bj) || (bi === DEALER.bi && bj === DEALER.bj) ? ghostSnap() : null;
      const hz = HB - SETBACK;
      const inside = (x: number, z: number) => sdRoundBox(x, z, cx, cz, HB, HB, RF) <= -SETBACK - 0.5;
      if (parkSet.has(`${bi},${bj}`)) {
        for (let k = 0; k < 90; k++) {
          const x = cx + rr(rng, -hz, hz), z = cz + rr(rng, -hz, hz);
          if (inside(x, z)) tree(x, z, rr(rng, 0.8, 1.5));
        }
        continue;
      }
      const nc = rng() < 0.45 ? 2 : 3, nr = rng() < 0.45 ? 2 : 3;
      const wc = Array.from({ length: nc }, () => rr(rng, 0.75, 1.25));
      const wr = Array.from({ length: nr }, () => rr(rng, 0.75, 1.25));
      const sc = wc.reduce((a, b) => a + b, 0), sr = wr.reduce((a, b) => a + b, 0);
      let x0 = cx - hz;
      for (let a = 0; a < nc; a++) {
        const cw = (wc[a] / sc) * hz * 2;
        let z0 = cz - hz;
        for (let b = 0; b < nr; b++) {
          const ch = (wr[b] / sr) * hz * 2;
          const lcx = x0 + cw / 2, lcz = z0 + ch / 2;
          // EDENFALL FUEL: every lot touching the station footprint is generated as usual (random sequence untouched) and then cleared
          const gasLot = bi === GAS.bi && bj === GAS.bj && x0 < GAS.rect.x1 && x0 + cw > GAS.rect.x0 && z0 < GAS.rect.z1 && z0 + ch > GAS.rect.z0;
          const undoGas = gasLot ? ghostSnap() : null;
          let w = cw - rr(rng, 5, 11), d = ch - rr(rng, 5, 11);
          let ok = false;
          for (let t = 0; t < 8 && !ok; t++) {
            ok = [[1, 1], [1, -1], [-1, 1], [-1, -1]].every(([sx, sz]) => inside(lcx + (sx * w) / 2, lcz + (sz * d) / 2));
            if (!ok) { w *= 0.9; d *= 0.9; }
          }
          const lsx = a === 0 ? -1 : a === nc - 1 ? 1 : 0, lsz = b === 0 ? -1 : b === nr - 1 ? 1 : 0;
          const landmark = lsx !== 0 && lsz !== 0; // lot that touches a junction
          if (ok && w > 12 && d > 12 && (landmark || rng() > 0.05)) {
            const bw0 = Math.min(w, 80), bd0 = Math.min(d, 80);
            if (landmark && bw0 > 16 && bd0 > 16) makeBuilding(lcx, lcz, bw0, bd0, Math.max(heightAt(lcx, lcz), 96), { sx: lsx, sz: lsz });
            else makeBuilding(lcx, lcz, bw0, bd0, heightAt(lcx, lcz));
          }
          else for (let k = 0; k < 5; k++) { const tx = lcx + rr(rng, -cw / 3, cw / 3), tz = lcz + rr(rng, -ch / 3, ch / 3); if (inside(tx, tz)) tree(tx, tz, 1); }
          if (undoGas) { undoGas(); gasLots.push([x0, z0, x0 + cw, z0 + ch]); }
          z0 += ch;
        }
        x0 += cw;
      }
      if (dropBlock) dropBlock();
    }

  /* EDENFALL GALLERIA: the enterable luxury mall on its own avenue plot */
  const mall = buildMall(root, obstacles, skyEnv);

  /* APEX MOTORS: the luxury car dealership on block (1,1) */
  const dealer = buildDealership(root, obstacles, skyEnv);

  /* EDENFALL FUEL: the gas station on the cleared lot(s) of block (3,2) */
  const gas = buildGasStation(root, obstacles, skyEnv, gasLots);

  /* fringe ring skyline */
  {
    const IN = RING_IN + SETBACK, OUT = RING_OUT - 9;
    // (the west fringe is the open beach: no towers west of the avenue sidewalk)
    const outside = (x: number, z: number) => sdRoundBox(x, z, 0, 0, RING_IN, RING_IN, RF) >= SETBACK + 0.5 && Math.abs(x) < OUT && Math.abs(z) < OUT && x > -(RING_IN + 2);
    const strips: [number, number, number, number][] = [
      [-IN, OUT, -OUT, -IN], [-IN, OUT, IN, OUT], [IN, OUT, -IN, IN],
    ];
    for (const [xa, xb, za, zb] of strips) {
      const horizontal = xb - xa > zb - za;
      const L = horizontal ? xb - xa : zb - za;
      const n = Math.round(L / 95);
      for (let k = 0; k < n; k++) {
        const t0 = (k / n) * L, t1 = ((k + 1) / n) * L;
        const lx0 = horizontal ? xa + t0 : xa, lx1 = horizontal ? xa + t1 : xb;
        const lz0 = horizontal ? za : za + t0, lz1 = horizontal ? zb : za + t1;
        const lcx = (lx0 + lx1) / 2, lcz = (lz0 + lz1) / 2;
        let w = lx1 - lx0 - rr(rng, 6, 14), d = lz1 - lz0 - rr(rng, 6, 14);
        let ok = false;
        for (let t = 0; t < 8 && !ok; t++) {
          ok = [[1, 1], [1, -1], [-1, 1], [-1, -1]].every(([sx, sz]) => outside(lcx + (sx * w) / 2, lcz + (sz * d) / 2));
          if (!ok) { w *= 0.9; d *= 0.9; }
        }
        if (ok && w > 14 && d > 14) {
          // the tower that would stand on the VILLA PARKWAY (north end of Ave C) is generated and then removed: the road passes through the skyline
          const clearsParkway = lcz < -IN && Math.abs(lcx) < Math.min(w, 80) / 2 + VD.hw + 8;
          // ... and the towers on the DESERT HIGHWAY gate (east end of the central avenue, z = 0) are cleared the same way
          const clearsDesert = lcx > IN && Math.abs(lcz) < Math.min(d, 80) / 2 + DESERT_PW + 10;
          const undo = clearsParkway || clearsDesert ? ghostSnap() : null;
          makeBuilding(lcx, lcz, Math.min(w, 80), Math.min(d, 80), heightAt(lcx, lcz) * 0.85);
          undo?.();
        }
      }
    }
  }

  facadeGeos.forEach((g, i) => mk(g, facadeMats[i], true, true));

  /* volumetric light shafts: streetlamps, billboards, and sunset rays slanting through the avenue canyons */
  const beamRng = mulberry32(5551);
  const beamBases: { x: number; z: number }[] = [];
  for (let i = 0; i < NODES; i++)
    for (let k = 0; k < 9; k++)
      // the sun sets due west: the east-west canyons stay open to it, a few rays also cross the north-south avenues
      beamBases.push(k < 7
        ? { x: rr(beamRng, -RING_IN + 60, RING_IN - 30), z: nodeZ(i) + rr(beamRng, -11, 11) }
        : { x: nodeX(i) + rr(beamRng, -4, 12), z: rr(beamRng, -RING_IN + 30, RING_IN - 30) });
  const volumetrics = buildVolumetrics(root, lampSpots, boardSpots, beamBases);
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x2a303b, roughness: 0.9 });
  const metalMat = new THREE.MeshStandardMaterial({ color: 0x5b6475, roughness: 0.4, metalness: 0.7 });
  const beaconMat = new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff2020, emissiveIntensity: 1 });
  const padMat = new THREE.MeshStandardMaterial({ map: helipadTex(), emissiveMap: helipadTex(), emissive: 0xffffff, emissiveIntensity: 0.2, roughness: 0.8 });
  const padLightMat = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xffb347, emissiveIntensity: 1 });
  mk(roofGeos, roofMat, true, true);
  mk(spireGeos, metalMat, true);
  mk(beaconGeos, beaconMat);
  mk(padGeos, padMat, false, true);
  mk(padLightGeos, padLightMat);
  crownNeon.forEach((g, k) => mk(g, neonMats[k]));
  signGeos.forEach((g, i) => mk(g, signMats[i]));
  ledGeos.forEach((g, i) => mk(g, led.all[i].mat));
  mk(ledFrameGeos, new THREE.MeshStandardMaterial({ color: 0x151822, roughness: 0.5, metalness: 0.6 }), true);
  // coloured light spill from the screens onto every junction
  for (let i = 0; i < NODES; i++)
    for (let j = 0; j < NODES; j++) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(150, 150), led.spill[(i * 3 + j * 5) % led.spill.length]);
      m.rotation.x = -Math.PI / 2;
      m.position.set(nodeX(i), 0.06, nodeZ(j));
      m.renderOrder = 2;
      root.add(m);
    }
  new TreeSystem(root, treeSpots);
  void SIGNS;
  void rpick;

  /* ------------------------------------------------------------------ west beach, ocean and pier */
  /* PALM GROVE VILLAS: the walled 25-villa neighbourhood north of the fringe ring, reached by the VILLA PARKWAY */
  const villas = buildVillas(root, obstacles, skyEnv, roadMat);

  const cave = buildCave(root, obstacles);
  const beach = buildBeach(root, obstacles, cave);

  /* NATURE EXPANSION · PART 1: connector highway -> suspension bridge -> pine forest highway (emissive lamps only, one InstancedMesh of pines) */
  const bridgeRig = buildBridge(root);
  const forest = buildForest(root);
  // open-world forest: the only solid things on the island are trunks, big boulders / spires, big river stones and bridge railings
  obstacles.push({ minx: forest.colliders.minx - 6, maxx: forest.colliders.maxx + 6, minz: forest.colliders.minz - 6, maxz: forest.colliders.maxz + 6, sd: forest.colliders.sd });

  /* GULF DESERT HIGHWAY + SAND DUNES east of the fringe ring (terrain is streamed around the camera) */
  const desert = buildDesert(root, obstacles, { laneMat, yellowMat });

  /* ------------------------------------------------------------------ drivable ground height */
  const kerb = (sd: number) => CURB_H * clamp(-sd / RAMP_W, 0, 1); // sd < 0 inside the slab outline
  const groundH = (x: number, z: number): number => {
    const cg = cave.groundH(x, z); // underground floor while the player is inside Bonnie's Puh
    if (cg !== null) return cg;
    if (x > 523.5) { const dg = desert.groundH(x, z); if (dg !== null) return dg; } // desert dunes + highway
    const rg = routeGroundH(x, z); // connector / approach / suspension bridge / forest highway
    if (rg !== null) return rg;
    let h = 0;
    const bi = Math.floor((x - nodeX(0)) / P), bj = Math.floor((z - nodeZ(0)) / P);
    if (bi >= 0 && bi < NBLK && bj >= 0 && bj < NBLK) {
      h = kerb(sdRoundBox(x, z, nodeX(bi) + P / 2, nodeZ(bj) + P / 2, HB, HB, RF));
    }
    if (Math.abs(x) > RING_IN - 1 || Math.abs(z) > RING_IN - 1) {
      const outerEdge = sdRoundBox(x, z, 0, 0, RING_OUT, RING_OUT, 14);
      h = Math.max(h, Math.min(kerb(-sdRoundBox(x, z, 0, 0, RING_IN, RING_IN, RF)), kerb(outerEdge)));
    }
    if (x < -BEACH_X0) return Math.max(pierH(x, z), sandH(x)); // open sand, shallows, wooden pier
    if (h >= CURB_H) return h;
    for (const o of islandH) {
      if (x < o.minx - RAMP_W || x > o.maxx + RAMP_W || z < o.minz - RAMP_W || z > o.maxz + RAMP_W) continue;
      h = Math.max(h, kerb(sdPoly(x, z, o.poly)));
    }
    for (const o of medianH) {
      if (x < o.minx - RAMP_W || x > o.maxx + RAMP_W || z < o.minz - RAMP_W || z > o.maxz + RAMP_W) continue;
      h = Math.max(h, kerb(sdSegment(x, z, o.ax, o.az, o.bx, o.bz) - MED_HW));
    }
    return h;
  };

  return {
    obstacles, groundH, laneMat, yellowMat, facadeMats, signMats, neonMats,
    lampMat, poolMat, beaconMat, padMat, padLightMat, setSignals, updateLed: led.update, volumetrics,
    minimap: { blocks, islands, medians, parks, slips, beach: beach.map, mall: mall.map, dealer: dealer.map, villas: villas.map, gas: gas.map },
    beach, mall, dealer, cave, villas, gas, desert,
    nature: { update: (lamp: number, t: number, env?: RiverEnv) => { bridgeRig.update(lamp, t); forest.update(lamp, t, env); }, bridge: bridgeRig, forest },
  };
}
