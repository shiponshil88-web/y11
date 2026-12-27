import { applySSS, GRASS_SSS, LEAF_SSS } from './sss';
import { makePaint } from './matte';
import { applyAsphalt } from './roadMat';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Bucket } from './bucket';
import { makeVillaMats } from './villaMats';
import { buildShell, buildInterior, houseLayout, floorAt, ceilAt, type HouseCtx, type Layout } from './villaInterior';
import { VD, VILLAS, VILLA_PRICE, RING_IN, type VillaDef } from './config';
import { MarkBuilder, sdRoundBox } from './geom';
import { makeCanvas, mulberry32 } from './math';
import { glowTex, type VillaMapData } from './shared';
import type { Obstacle } from './city';
import { villaStore, villaTag } from './villaStore';
import { makePalms, type PalmSpot } from './palms';

/**
 * PALM GROVE VILLAS - the 25-villa luxury neighbourhood north of the city.
 * Modern white-concrete-and-glass villas with a private driveway pad, a front gate, an illuminated backyard pool and warm architectural
 * lighting at night; a floating roadside marker at every driveway shows "VILLA #XX - 400 CC" (or OWNED once bought).
 * Everything is merged per material, palms are instanced; collision = house, walls, hedges, columns, lamp posts and palm trunks.
 */
export interface VillaEnv { t: number; dayF: number; lamp: number; win: number; lane: number; px?: number; pz?: number }
export interface Villas {
  update: (e: VillaEnv) => void;
  map: VillaMapData;
  /** the villa whose driveway pad (car) / front gate or pad (on foot) contains this point */
  zoneAt: (x: number, z: number, onFoot: boolean) => VillaDef | null;
  /** walkable interiors: level-aware floor height (null = outside any villa), ceiling height, wall lists per storey */
  floorH: (x: number, z: number, y: number) => number | null;
  ceilH: (x: number, z: number, y: number) => number;
  groundObs: Obstacle[];
  upperObs: Obstacle[];
  dispose: () => void;
}

const ROAD_SIZE = (RING_IN + 2) * 2; // the city road plane (the asphalt texture is mapped in world space from it)
const PARK_Y = 0.125; // the parkway lies on the fringe sidewalk slab (CURB_H = 0.12)
const AVAIL = '#2dd4bf', OWNED = '#fbbf24';

type Rect4 = [number, number, number, number];

/** flat quad (optionally sloped) with world-space asphalt UVs */
function flatQuad(x0: number, z0: number, x1: number, z1: number, yA: number, yB = yA, uv = true): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const pos = [x0, yA, z0, x1, yA, z0, x1, yB, z1, x0, yB, z1];
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  const u = (x: number) => (x + ROAD_SIZE / 2) / ROAD_SIZE, v = (z: number) => (ROAD_SIZE / 2 - z) / ROAD_SIZE;
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv ? [u(x0), v(z0), u(x1), v(z0), u(x1), v(z1), u(x0), v(z1)] : [0, 0, 1, 0, 1, 1, 0, 1], 2));
  g.setIndex([0, 3, 1, 1, 3, 2]);
  return g;
}
function flatDisc(cx: number, cz: number, r: number, y: number, seg = 48): THREE.BufferGeometry {
  const pos: number[] = [cx, y, cz], uvs: number[] = [], idx: number[] = [], nor: number[] = [0, 1, 0];
  const u = (x: number) => (x + ROAD_SIZE / 2) / ROAD_SIZE, v = (z: number) => (ROAD_SIZE / 2 - z) / ROAD_SIZE;
  uvs.push(u(cx), v(cz));
  for (let k = 0; k <= seg; k++) {
    const a = (k / seg) * Math.PI * 2, x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
    pos.push(x, y, z); nor.push(0, 1, 0); uvs.push(u(x), v(z));
    if (k < seg) idx.push(0, k + 2, k + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  return g;
}

function canvasTex(c: HTMLCanvasElement) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** "VILLA #07 - 400 CC" / "VILLA #07 - OWNED" roadside board */
function drawSign(c: HTMLCanvasElement, id: number, owned: boolean) {
  const g = c.getContext('2d')!, w = c.width, h = c.height, col = owned ? OWNED : AVAIL;
  g.clearRect(0, 0, w, h);
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#0d1424'); bg.addColorStop(1, '#060a14');
  g.fillStyle = bg;
  g.beginPath(); g.roundRect(4, 4, w - 8, h - 8, 18); g.fill();
  g.lineWidth = 7; g.strokeStyle = col; g.shadowColor = col; g.shadowBlur = 14;
  g.beginPath(); g.roundRect(10, 10, w - 20, h - 20, 14); g.stroke();
  g.shadowBlur = 8;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `900 46px Orbitron, "Segoe UI", sans-serif`;
  g.fillStyle = '#ffffff';
  const tag = villaTag(id) + ' — ';
  const val = owned ? 'OWNED' : `${VILLA_PRICE} CC`;
  const w1 = g.measureText(tag).width, w2 = g.measureText(val).width, x0 = (w - (w1 + w2)) / 2;
  g.textAlign = 'left';
  g.fillText(tag, x0, h / 2 + 2);
  g.fillStyle = col; g.shadowColor = col;
  g.fillText(val, x0 + w1, h / 2 + 2);
}

function drawGateSign(c: HTMLCanvasElement) {
  const g = c.getContext('2d')!, w = c.width, h = c.height;
  g.fillStyle = '#070b16'; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#2dd4bf'; g.lineWidth = 6; g.shadowColor = '#2dd4bf'; g.shadowBlur = 12;
  g.strokeRect(10, 10, w - 20, h - 20);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = '900 74px Orbitron, "Segoe UI", sans-serif'; g.fillStyle = '#ffffff';
  g.fillText('PALM GROVE VILLAS', w / 2, h * 0.4);
  g.font = '700 32px Orbitron, "Segoe UI", sans-serif'; g.fillStyle = '#fbbf24'; g.shadowColor = '#fbbf24';
  g.fillText(`25 LUXURY VILLAS · ${VILLA_PRICE} CC EACH`, w / 2, h * 0.76);
}

export function buildVillas(root: THREE.Group, obstacles: Obstacle[], skyEnv: THREE.Texture | null, roadMat: THREE.MeshStandardMaterial): Villas {
  const rng = mulberry32(25251);
  const group = new THREE.Group();
  group.name = 'palm-grove-villas';
  root.add(group);

  /* ------------------------------------------------------------------ materials */
  const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ envMap: skyEnv, ...o });
  const M = {
    concrete: std({ color: 0xf1f2f4, roughness: 0.82, envMapIntensity: 0.25, emissive: 0xffcf8a, emissiveIntensity: 0 }),
    concreteDk: std({ color: 0x2b2f38, roughness: 0.7, envMapIntensity: 0.3 }),
    steel: std({ color: 0x1c2027, roughness: 0.4, metalness: 0.7, envMapIntensity: 0.6 }),
    glass: std({ color: 0x4a7a92, roughness: 0.05, metalness: 0.35, envMapIntensity: 1.1, emissive: 0xffbe55, emissiveIntensity: 0.05, transparent: true, opacity: 0.34, depthWrite: false }),
    wood: std({ color: 0x8c5a38, roughness: 0.7, envMapIntensity: 0.2 }),
    stone: std({ color: 0x5d626b, roughness: 0.92, envMapIntensity: 0.2 }),
    deck: std({ color: 0x9a6b44, roughness: 0.8, envMapIntensity: 0.15 }),
    patio: std({ color: 0xd8d2c6, roughness: 0.85, envMapIntensity: 0.2 }),
    pave: std({ color: 0xb4b7bd, roughness: 0.9, envMapIntensity: 0.15 }),
    padM: std({ color: 0xc9cbd0, roughness: 0.9, envMapIntensity: 0.15 }),
    padInlay: std({ color: 0x555a63, roughness: 0.9 }),
    hedge: std({ color: 0x1f4d2e, roughness: 1 }),
    shrub: std({ color: 0x2e7a43, roughness: 0.95 }),
    lawn: std({ color: 0x2f6b3d, roughness: 1, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }),
    lounger: std({ color: 0xf8fafc, roughness: 0.6 }),
    wall: std({ color: 0xe9eaee, roughness: 0.85, envMapIntensity: 0.2, emissive: 0xffcf8a, emissiveIntensity: 0 }),
    lampPole: std({ color: 0x2a303d, roughness: 0.6, metalness: 0.5 }),
    poolWater: new THREE.MeshStandardMaterial({ color: 0x14a8cc, emissive: 0x1fd6ff, emissiveIntensity: 0.15, roughness: 0.08, metalness: 0.2, transparent: true, opacity: 0.93 }),
    warm: new THREE.MeshStandardMaterial({ color: 0x2a2216, emissive: 0xffbe55, emissiveIntensity: 0.15 }),
    lampHead: new THREE.MeshStandardMaterial({ color: 0x222831, emissive: 0xffb25c, emissiveIntensity: 0.1 }),
    kerb: std({ color: 0xe6e7ea, roughness: 0.8 }),
    islandLawn: std({ color: 0x2f6b3d, roughness: 1 }),
  };
  for (const m of [M.lawn, M.islandLawn]) applySSS(m, GRASS_SSS);
  for (const m of [M.hedge, M.shrub]) applySSS(m, LEAF_SSS);
  M.glass.side = THREE.DoubleSide;
  const VM = makeVillaMats(skyEnv);
  const glowMat = (c: number) => new THREE.MeshBasicMaterial({
    map: glowTex, color: c, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -10,
  });
  const G = { warm: glowMat(0xffc070), pool: glowMat(0x38d8ff), street: glowMat(0xffb35c) };
  const asphalt = applyAsphalt(roadMat.clone(), { mode: 'plain' });
  asphalt.polygonOffset = true; asphalt.polygonOffsetFactor = -1; asphalt.polygonOffsetUnits = -2; asphalt.side = THREE.DoubleSide;
  const paint = (color: number) => makePaint(new THREE.MeshStandardMaterial({ color, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 }));
  const markWhite = paint(0xd6d8dc), markYellow = paint(0xf5c518);

  const solid = new Bucket(), flat = new Bucket(), emit = new Bucket(), glow = new Bucket();
  const palms: PalmSpot[] = [];
  const groundObs: Obstacle[] = [], upperObs: Obstacle[] = [];
  const mkObs = (minx: number, maxx: number, minz: number, maxz: number, noWalk = false): Obstacle => {
    const cx = (minx + maxx) / 2, cz = (minz + maxz) / 2, hx = (maxx - minx) / 2, hz = (maxz - minz) / 2;
    return { minx, maxx, minz, maxz, noWalk, sd: (x, z) => sdRoundBox(x, z, cx, cz, hx, hz, 0) };
  };
  const addObs = (minx: number, maxx: number, minz: number, maxz: number, noWalk = false) => { obstacles.push(mkObs(minx, maxx, minz, maxz, noWalk)); };
  const addCircleObs = (x: number, z: number, r: number) => obstacles.push({ minx: x - r, maxx: x + r, minz: z - r, maxz: z + r, sd: (px, pz) => Math.hypot(px - x, pz - z) - r });
  const palm = (x: number, z: number, solidTrunk = false, y = 0) => {
    palms.push({ x, z, y, s: 0.85 + rng() * 0.4, yaw: rng() * Math.PI * 2 });
    if (solidTrunk) addCircleObs(x, z, 0.5);
  };
  const glowQuad = (mat: THREE.Material, x: number, z: number, size: number, y: number) => {
    const g = new THREE.PlaneGeometry(size, size);
    g.rotateX(-Math.PI / 2); g.translate(x, y, z);
    glow.add(mat, g);
  };

  /* ------------------------------------------------------------------ ground, roads, sidewalks */
  const { x0: DX0, x1: DX1, zN, zS, hw, streetHW, streetX, streets, round } = VD;
  {
    const g = new THREE.PlaneGeometry(DX1 - DX0, zS - zN);
    g.rotateX(-Math.PI / 2); g.translate((DX0 + DX1) / 2, 0.01, (zN + zS) / 2);
    const lawn = new THREE.Mesh(g, M.lawn);
    lawn.receiveShadow = true;
    group.add(lawn);
  }
  const pz0 = VD.parkway.z0, pz1 = VD.parkway.z1; // -413 (south end) .. -523 (north end of the ring slab)
  const roads: Rect4[] = [[-hw, round.z, hw, pz1]];
  for (const zc of streets) roads.push([-streetX, zc - streetHW, streetX, zc + streetHW]);
  const discs: [number, number, number][] = [[round.x, round.z, round.r]];
  for (const zc of streets) for (const sx of [-1, 1]) discs.push([sx * streetX, zc, 14]);
  const roadGeos: THREE.BufferGeometry[] = [];
  for (const [a, b, c, d] of roads) roadGeos.push(flatQuad(a, b, c, d, 0.03));
  for (const [x, z, r] of discs) roadGeos.push(flatDisc(x, z, r, 0.03));
  // parkway across the fringe ring: lies on the sidewalk slab, with the same kerb bevels the slab has at both ends
  roadGeos.push(flatQuad(-hw, pz1 + 0.6, hw, pz0 - 0.6, PARK_Y));
  roadGeos.push(flatQuad(-hw, pz0 - 0.6, hw, pz0, PARK_Y, 0.03)); // south ramp (down onto the avenue)
  roadGeos.push(flatQuad(-hw, pz1, hw, pz1 + 0.6, 0.03, PARK_Y)); // north ramp (down onto the district road)
  {
    const g = mergeGeometries(roadGeos, false)!;
    roadGeos.forEach((x) => x.dispose());
    const m = new THREE.Mesh(g, asphalt);
    m.receiveShadow = true;
    group.add(m);
  }

  /* road paint */
  const mW = new MarkBuilder(0.065), mY = new MarkBuilder(0.066), pW = new MarkBuilder(PARK_Y + 0.012), pY = new MarkBuilder(PARK_Y + 0.013);
  const rect = (b: MarkBuilder, x0: number, z0: number, x1: number, z1: number) => b.quad([x0, z0], [x1, z0], [x1, z1], [x0, z1]);
  const gaps = streets.map((zc) => [zc - streetHW - 0.6, zc + streetHW + 0.6] as [number, number]).sort((a, b) => a[0] - b[0]); // junction windows along the spine
  const spineSegs: [number, number][] = [];
  {
    let a = round.z + round.r; // north end (circle edge)
    for (const [g0, g1] of gaps) { spineSegs.push([a, g0]); a = g1; }
    spineSegs.push([a, pz1]);
  }
  const paintSpine = (bW: MarkBuilder, bY: MarkBuilder, za: number, zb: number) => {
    for (const s of [-1, 1]) {
      rect(bY, s * 0.2 - 0.07, za, s * 0.2 + 0.07, zb); // double yellow
      rect(bW, s * (hw - 0.6) - 0.07, za, s * (hw - 0.6) + 0.07, zb); // edge line
      for (let z = za + 1; z + 3 < zb; z += 9) rect(bW, s * hw * 0.5 - 0.07, z, s * hw * 0.5 + 0.07, z + 3); // lane dashes
    }
  };
  for (const [za, zb] of spineSegs) paintSpine(mW, mY, za, zb);
  paintSpine(pW, pY, pz1 + 1, pz0 - 1);
  for (const zc of streets) {
    for (const s of [-1, 1]) {
      const xa = hw + 0.6, xb = streetX - 4;
      for (let x = xa + 1; x + 3 < xb; x += 9) rect(mW, s * x, zc - 0.07, s * (x + 3), zc + 0.07);
      for (const t of [-1, 1]) {
        rect(mW, Math.min(s * xa, s * xb), zc + t * (streetHW - 0.6) - 0.07, Math.max(s * xa, s * xb), zc + t * (streetHW - 0.6) + 0.07);
      }
    }
  }
  {
    // roundabout: outer edge line + the dashed circulating lane
    const ring = (r: number, a0: number, a1: number, n: number) => Array.from({ length: n + 1 }, (_, k) => [round.x + Math.cos(a0 + ((a1 - a0) * k) / n) * r, round.z + Math.sin(a0 + ((a1 - a0) * k) / n) * r] as [number, number]);
    mW.ribbon(ring(round.r - 0.8, 0, Math.PI * 2, 64), 0.14);
    mW.ribbon(ring(round.r - 0.8, 0, Math.PI * 2, 64), 0.14);
    for (let k = 0; k < 32; k += 2) mW.ribbon(ring(round.r * 0.62, (k / 32) * Math.PI * 2, ((k + 1) / 32) * Math.PI * 2, 3), 0.12);
  }
  for (const [b, mat] of [[mW, markWhite], [pW, markWhite], [mY, markYellow], [pY, markYellow]] as [MarkBuilder, THREE.Material][]) {
    const m = new THREE.Mesh(b.build(), mat);
    m.receiveShadow = true;
    m.renderOrder = 3; m.frustumCulled = false;
    group.add(m);
  }

  /* sidewalks along the spine and both sides of each street */
  const strip = (x0: number, x1: number, z0: number, z1: number) => flat.box(M.pave, x0, x1, 0, 0.05, z0, z1);
  for (const s of [-1, 1]) for (const [za, zb] of spineSegs) strip(s * hw, s * (hw + 3), za, zb);
  for (const zc of streets) for (const s of [-1, 1]) for (const t of [-1, 1]) strip(Math.min(s * (hw + 3), s * 250), Math.max(s * (hw + 3), s * 250), t > 0 ? zc + streetHW : zc - streetHW - 3, t > 0 ? zc + streetHW + 3 : zc - streetHW);

  /* roundabout island: kerb ring, lawn, three palms */
  {
    const R = 7.6;
    const ringG = new THREE.RingGeometry(R, R + 0.7, 48); ringG.rotateX(-Math.PI / 2); ringG.translate(round.x, 0.1, round.z);
    flat.add(M.kerb, ringG);
    const disc = new THREE.CircleGeometry(R, 40); disc.rotateX(-Math.PI / 2); disc.translate(round.x, 0.09, round.z);
    flat.add(M.islandLawn, disc);
    for (let k = 0; k < 3; k++) { const a = (k / 3) * Math.PI * 2 + 0.5; palm(round.x + Math.cos(a) * 3.2, round.z + Math.sin(a) * 3.2, false, 0.09); }
    addCircleObs(round.x, round.z, R + 0.8);
    const lg = new THREE.CylinderGeometry(0.35, 0.35, 0.25, 10); lg.translate(round.x, 0.22, round.z);
    emit.add(M.warm, lg);
  }

  /* ------------------------------------------------------------------ street lamps */
  const lamp = (x: number, z: number, armDirX: number, armDirZ: number, y0 = 0) => {
    const pole = new THREE.CylinderGeometry(0.11, 0.17, 7.4, 8); pole.translate(x, y0 + 3.7, z);
    solid.add(M.lampPole, pole);
    const ax = x + armDirX * 1.7, az = z + armDirZ * 1.7;
    solid.box(M.lampPole, Math.min(x, ax) - 0.07, Math.max(x, ax) + 0.07, y0 + 7.3, y0 + 7.45, Math.min(z, az) - 0.07, Math.max(z, az) + 0.07);
    const hx = armDirX !== 0 ? 0.9 : 0.3, hz = armDirZ !== 0 ? 0.9 : 0.3;
    emit.box(M.lampHead, ax - hx, ax + hx, y0 + 7.15, y0 + 7.32, az - hz, az + hz);
    glowQuad(G.street, ax, az, 18, y0 + 0.08);
    addCircleObs(x, z, 0.3);
  };
  [-232, -160, -88, 88, 160, 232].forEach((x, i) => {
    for (const zc of streets) {
      lamp(x, zc + streetHW + 1.5, 0, -1, 0.0);
      lamp(i % 2 ? x + 3 : x - 3, zc - streetHW - 1.5, 0, 1, 0.0);
    }
  });
  {
    let k = 0;
    for (let z = -560; z > -950; z -= 46, k++) {
      if (streets.some((zc) => Math.abs(z - zc) < 17)) continue;
      const s = k % 2 ? 1 : -1;
      lamp(s * (hw + 1.8), z, -s, 0);
    }
    for (const [i, z] of [-430, -466, -502].entries()) {
      const s = i % 2 ? 1 : -1;
      lamp(s * (hw + 2.4), z, -s, 0, 0.12);
    }
  }

  /* ------------------------------------------------------------------ palm-lined roads */
  for (const s of [-1, 1]) {
    for (let z = -545; z > -945; z -= 22) {
      if (streets.some((zc) => Math.abs(z - zc) < 19)) continue;
      palm(s * (hw + 5.8), z + (rng() - 0.5) * 3, true);
    }
    for (let z = -432; z > -520; z -= 20) palm(s * (hw + 4.6), z, true, 0.12);
  }

  /* ------------------------------------------------------------------ perimeter walls, south hedge, gateway arch */
  {
    const wall = (x0: number, x1: number, z0: number, z1: number) => { solid.box(M.wall, x0, x1, 0, 2.4, z0, z1); solid.box(M.concreteDk, x0 - 0.05, x1 + 0.05, 2.4, 2.5, z0 - 0.05, z1 + 0.05); addObs(Math.min(x0, x1), Math.max(x0, x1), Math.min(z0, z1), Math.max(z0, z1)); };
    wall(DX0 - 0.6, DX0 + 0.6, zN, zS);
    wall(DX1 - 0.6, DX1 + 0.6, zN, zS);
    wall(DX0, DX1, zN - 0.6, zN + 0.6);
    solid.box(M.hedge, DX0, -14.5, 0, 2.0, zS - 0.9, zS + 0.9); addObs(DX0, -14.5, zS - 0.9, zS + 0.9);
    solid.box(M.hedge, 14.5, DX1, 0, 2.0, zS - 0.9, zS + 0.9); addObs(14.5, DX1, zS - 0.9, zS + 0.9);
    // gateway: two pylons, a beam and the lit sign (8.6 m clearance)
    const gz = VD.gateZ;
    for (const s of [-1, 1]) {
      solid.box(M.concrete, s * 13 - 1.5, s * 13 + 1.5, 0, 11.2, gz - 1.5, gz + 1.5);
      solid.box(M.concreteDk, s * 13 - 1.65, s * 13 + 1.65, 11.2, 11.5, gz - 1.65, gz + 1.65);
      emit.box(M.warm, s * 13 - 0.15, s * 13 + 0.15, 0.4, 4, gz - 1.56, gz - 1.5);
      for (const sx of [-1, 1]) emit.box(VM.cyan, s * 13 + sx * 1.4 - 0.05, s * 13 + sx * 1.4 + 0.05, 0.3, 11.1, gz - 1.7, gz - 1.64); // pylon edge LED
      emit.box(VM.amber, s * 13 - 1.4, s * 13 + 1.4, 11.12, 11.18, gz - 1.5, gz + 1.5);
      emit.box(M.warm, s * 13 - 0.15, s * 13 + 0.15, 0.4, 4, gz + 1.5, gz + 1.56);
      addObs(s * 13 - 1.5, s * 13 + 1.5, gz - 1.5, gz + 1.5);
      palm(s * 17.6, gz + 2, true); palm(s * 17.6, gz - 5, true);
    }
    solid.box(M.concrete, -14, 14, 7.6, 11.2, gz - 1.2, gz + 1.2);
    emit.box(VM.cool, -14, 14, 7.5, 7.6, gz - 1.0, gz - 0.9); emit.box(VM.cool, -14, 14, 7.5, 7.6, gz + 0.9, gz + 1.0); emit.box(VM.amber, -13.8, 13.8, 7.45, 7.55, gz - 0.2, gz + 0.2);
    solid.box(M.concreteDk, -14.2, 14.2, 11.2, 11.4, gz - 1.4, gz + 1.4);
    const c = makeCanvas(1024, 192);
    drawGateSign(c);
    const gateMat = new THREE.MeshBasicMaterial({ map: canvasTex(c), toneMapped: false });
    for (const s of [1, -1]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(18.7, 3.5), gateMat);
      p.position.set(0, 9.4, gz + s * 1.24);
      if (s < 0) p.rotation.y = Math.PI;
      group.add(p);
    }
  }

  /* ------------------------------------------------------------------ the 25 villas */
  const signCanvases = new Map<number, { c: HTMLCanvasElement; tex: THREE.CanvasTexture; mesh: THREE.Mesh; owned: boolean }>();
  const diamondMats = { avail: new THREE.MeshStandardMaterial({ color: 0x063a35, emissive: 0x2dd4bf, emissiveIntensity: 1.6, roughness: 0.3 }), owned: new THREE.MeshStandardMaterial({ color: 0x3a2a05, emissive: 0xfbbf24, emissiveIntensity: 1.6, roughness: 0.3 }) };
  const diamonds: { mesh: THREE.Mesh; id: number; ph: number }[] = [];
  const diamondGeo = new THREE.OctahedronGeometry(0.55, 0);
  const signGeo = new THREE.PlaneGeometry(6, 1);
  const mapVillas: VillaMapData['villas'] = [];

  const interiors: { d: VillaDef; L: Layout; cx: number; cz: number; hx: number; hz: number; group: THREE.Group | null; build: () => THREE.Group }[] = [];
  const buildVilla = (d: VillaDef) => {
    const X = (u: number) => d.cx + u, Z = (v: number) => d.zf + d.dir * v;
    const mirror = d.id % 2 === 0 && !d.grand ? -1 : 1;
    const LW = d.hw;
    /** lot-local box (u across, v from the street) */
    const lb = (b: Bucket, mat: THREE.Material, u0: number, u1: number, v0: number, v1: number, y0: number, y1: number) => {
      const za = Z(v0), zb = Z(v1);
      b.box(mat, X(Math.min(u0, u1)), X(Math.max(u0, u1)), y0, y1, Math.min(za, zb), Math.max(za, zb));
    };
    const obs = (u0: number, u1: number, v0: number, v1: number) => {
      const za = Z(v0), zb = Z(v1);
      addObs(X(Math.min(u0, u1)), X(Math.max(u0, u1)), Math.min(za, zb), Math.max(za, zb));
    };
    const accent = d.id % 3 === 0 ? M.stone : M.wood;

    // ---- driveway pad (with dark inlay edge strips), walkway to the front door
    lb(flat, M.padM, -22, -12, -3, 24, 0, 0.08);
    lb(flat, M.padInlay, -22, -21.6, -3, 24, 0.08, 0.086); lb(flat, M.padInlay, -12.4, -12, -3, 24, 0.08, 0.086);
    for (let v = 4; v < 24; v += 5) lb(flat, M.padInlay, -22, -12, v, v + 0.12, 0.08, 0.086);
    lb(flat, M.patio, 4, 9, 3, 27, 0, 0.07);
    for (let v = 6; v < 26; v += 4) lb(flat, M.padInlay, 5, 8, v, v + 0.12, 0.07, 0.076);

    // ---- low front wall with the driveway gap + the pedestrian gate
    for (const [u0, u1] of [[-LW, -22], [-12, 2.6], [10.4, LW]] as [number, number][]) {
      lb(solid, M.wall, u0, u1, 3, 3.5, 0, 1.1); lb(solid, M.concreteDk, u0, u1, 2.95, 3.55, 1.1, 1.18);
      obs(u0, u1, 3, 3.5);
    }
    for (const u of [3.1, 9.9]) {
      lb(solid, M.concrete, u - 0.5, u + 0.5, 2.7, 3.8, 0, 1.9);
      lb(solid, M.concreteDk, u - 0.6, u + 0.6, 2.6, 3.9, 1.9, 2.0);
      lb(emit, M.warm, u - 0.25, u + 0.25, 2.95, 3.55, 2.0, 2.3);
    }
    lb(solid, M.steel, 3.6, 3.75, 3, 6.6, 0.1, 1.5); // gate leaf swung open
    // architectural LED: cool-white vertical strips down every driveway / gate pillar, cyan + amber driveway edge lines
    for (const u of [3.1, 9.9]) { lb(emit, VM.cool, u - 0.06, u + 0.06, 2.66, 2.7, 0.15, 1.85); lb(emit, VM.cool, u - 0.06, u + 0.06, 3.8, 3.84, 0.15, 1.85); }
    lb(emit, VM.cyan, -22.08, -21.96, -3, 24, 0.086, 0.1); lb(emit, VM.cyan, -12.04, -11.92, -3, 24, 0.086, 0.1);
    lb(emit, VM.amber, 3.3, 3.36, 3.6, 27, 0.07, 0.09); lb(emit, VM.amber, 9.64, 9.7, 3.6, 27, 0.07, 0.09);

    // ---- hedges round the back and sides
    lb(solid, M.hedge, -LW, LW, 78.4, 80, 0, 1.8); obs(-LW, LW, 78.4, 80);
    lb(solid, M.hedge, -LW, -LW + 1.4, 3.5, 80, 0, 1.8); obs(-LW, -LW + 1.4, 3.5, 80);
    lb(solid, M.hedge, LW - 1.4, LW, 3.5, 80, 0, 1.8); obs(LW - 1.4, LW, 3.5, 80);

    // ---- the house: hollow, walkable white-concrete + tinted-glass mansion (see villaInterior.ts)
    const L = houseLayout(d);
    const { gU, uU0, uU1 } = L;
    const mkRect = (list: Obstacle[]) => (u0: number, u1: number, v0: number, v1: number) => {
      const za = Z(v0), zb = Z(v1);
      list.push(mkObs(X(Math.min(u0, u1)), X(Math.max(u0, u1)), Math.min(za, zb), Math.max(za, zb)));
    };
    const ctx: HouseCtx = { d, L, X, Z, lb, solid, emit, M: M as unknown as Record<string, THREE.Material>, I: VM, accent, gO: mkRect(groundObs), uO: mkRect(upperObs) };
    buildShell(ctx);
    if (mirror > 0) lb(solid, accent, uU0, uU0 + 3.0, 24.75, 25.15, 3.75, 6.95); else lb(solid, accent, uU1 - 3.0, uU1, 24.75, 25.15, 3.75, 6.95);
    // car-only collision for the whole house footprint (the on-foot walker uses the hollow wall lists instead)
    { const za = Z(27), zb = Z(52); addObs(X(-gU), X(gU), Math.min(za, zb), Math.max(za, zb), true); }
    // cantilever support + its collision
    const colU = mirror > 0 ? uU1 - 1 : uU0 + 1;
    lb(solid, M.steel, colU - 0.2, colU + 0.2, 25.4, 25.8, 0, 3.7); obs(colU - 0.25, colU + 0.25, 25.35, 25.85);
    // upper roof slab + trim, entry canopy over the door, terrace balustrade
    lb(solid, M.concrete, uU0 - 0.6, uU1 + 0.6, 24, 48, 7.0, 7.3);
    lb(solid, M.concreteDk, uU0 - 0.2, uU1 + 0.2, 23.8, 48.2, 7.3, 7.38);
    lb(solid, M.glass, mirror > 0 ? -gU : uU1 + 0.5, mirror > 0 ? uU0 - 0.5 : gU, 26.1, 26.2, 3.95, 4.95);
    lb(solid, M.steel, 3.5, 9.5, 22, 27, 3.0, 3.2);
    lb(solid, M.steel, 3.55, 3.85, 22, 22.3, 0, 3.0); lb(solid, M.steel, 9.15, 9.45, 22, 22.3, 0, 3.0);
    lb(emit, VM.cool, 3.5, 9.5, 21.94, 22.0, 3.0, 3.2); // canopy edge LED
    // roof plant
    lb(solid, M.concreteDk, mirror > 0 ? uU1 - 6 : uU0 + 2, mirror > 0 ? uU1 - 2 : uU0 + 6, 30, 34, 7.38, 8.1);
    interiors.push({ d, L, cx: X(0), cz: Z(39.5), hx: gU + (L.grand ? 10 : 10), hz: 20, group: null, build: () => buildInterior(ctx) });

    // ---- warm architectural lighting (sconces, downlights, bollards, uplights) + their light pools
    lb(emit, M.warm, 4.4, 4.7, 26.7, 26.85, 2.1, 2.7); lb(emit, M.warm, 8.3, 8.6, 26.7, 26.85, 2.1, 2.7);
    lb(emit, M.warm, 5.3, 7.7, 22.6, 26.6, 2.96, 3.0);
    lb(emit, M.warm, -gU + 3.5, -gU + 4.1, 26.7, 26.85, 2.3, 3.1); lb(emit, M.warm, gU - 3.5, gU - 2.9, 26.7, 26.85, 2.3, 3.1);
    { const ua = mirror > 0 ? uU0 + 3.2 : uU0 + 1, ub = mirror > 0 ? uU1 - 1 : uU1 - 3.2; lb(emit, M.warm, ua, ub, 24.7, 24.82, 6.55, 6.62); } // upper-floor cove light
    lb(emit, M.warm, -gU, gU, 52.1, 52.3, 3.56, 3.62); // rear cove
    for (const u of [3.6, 9.4]) for (const v of [8, 14, 20]) lb(emit, M.warm, u - 0.12, u + 0.12, v - 0.12, v + 0.12, 0, 0.7);
    for (const u of [-22.2, -11.8]) lb(emit, M.warm, u - 0.1, u + 0.1, 23.7, 23.9, 0, 0.4);
    glowQuad(G.warm, X(6.5), Z(23), 15, 0.075);
    glowQuad(G.warm, X(6.5), Z(11), 13, 0.074);
    glowQuad(G.warm, X(-17), Z(12), 17, 0.073);
    glowQuad(G.warm, X(-gU + 4), Z(24), 9, 0.072);

    // ---- backyard: timber deck, stone patio, the illuminated pool, loungers
    const pu = d.grand ? 18 : 12, pv1 = d.grand ? 74 : 72;
    lb(flat, M.deck, -gU, gU, 52, 58, 0, 0.12);
    lb(flat, M.patio, -(pu + 6), pu + 6, 58, pv1 + 2, 0, 0.1);
    lb(solid, M.patio, -pu - 0.5, pu + 0.5, 59.5, 60, 0.1, 0.2); lb(solid, M.patio, -pu - 0.5, pu + 0.5, pv1, pv1 + 0.5, 0.1, 0.2);
    lb(solid, M.patio, -pu - 0.5, -pu, 59.5, pv1 + 0.5, 0.1, 0.2); lb(solid, M.patio, pu, pu + 0.5, 59.5, pv1 + 0.5, 0.1, 0.2);
    {
      const za = Z(60), zb = Z(pv1);
      const w = new THREE.PlaneGeometry(pu * 2, Math.abs(zb - za));
      w.rotateX(-Math.PI / 2); w.translate(X(0), 0.15, (za + zb) / 2);
      flat.add(M.poolWater, w);
      glowQuad(G.pool, X(0), (za + zb) / 2, Math.max(pu * 2, Math.abs(zb - za)) + 14, 0.17);
    }
    for (const u of [-(pu + 4.2), pu + 4.2]) for (const v of [62, 66.5]) {
      lb(solid, M.lounger, u - 0.45, u + 0.45, v, v + 2.1, 0.1, 0.4);
      lb(solid, M.lounger, u - 0.45, u + 0.45, v + 1.6, v + 2.1, 0.4, 0.95);
    }
    lb(emit, M.warm, -gU, gU, 52.15, 52.3, 0.12, 0.2); // deck edge light strip
    // glowing infinity-pool edge: cyan LED coping + amber deck-line
    lb(emit, VM.cyan, -pu, -pu + 0.14, 60, pv1, 0.14, 0.21); lb(emit, VM.cyan, pu - 0.14, pu, 60, pv1, 0.14, 0.21);
    lb(emit, VM.cyan, -pu, pu, 60, 60.14, 0.14, 0.21); lb(emit, VM.cool, -pu, pu, pv1 - 0.14, pv1, 0.14, 0.21);
    lb(emit, VM.amber, -(pu + 6), pu + 6, 58, 58.1, 0.1, 0.13);
    glowQuad(G.warm, X(0), Z(55), Math.max(18, gU * 1.1), 0.13);

    // ---- landscaping: shrubs flanking the walkway, palms with uplights
    const shrubs: THREE.BufferGeometry[] = [];
    for (const [u, v, r] of [[2.4, 8, 0.8], [10.7, 8, 0.8], [2.4, 18, 0.7], [10.7, 18, 0.7], [-26, 20, 1.0], [26, 22, 1.0], [-8, 28.5, 0.8], [18, 28.5, 0.8]] as [number, number, number][]) {
      const g = new THREE.SphereGeometry(r, 10, 8); g.scale(1, 0.8, 1); g.translate(X(u), r * 0.7, Z(v)); shrubs.push(g);
    }
    for (const g of shrubs) solid.add(M.shrub, g);
    const pl: [number, number][] = [[-LW + 5, 11], [LW - 6, 13], [-LW + 5, 66], [LW - 5, 66]];
    if (d.grand) pl.push([-44, 14], [46, 16], [-40, 40], [44, 62]);
    for (const [u, v] of pl) {
      palm(X(u), Z(v), true);
      lb(emit, M.warm, u - 0.15, u + 0.15, v - 1.0, v - 0.7, 0, 0.25);
    }
    // street frontage palms on the sidewalk (clear of the driveway apron and the marker)
    palm(X(24), Z(-1.5), true); palm(X(-LW + 3.5), Z(-1.5), true);

    // ---- property marker: roadside board on twin posts + a floating, spinning diamond (colour-coded available / owned)
    const mx = d.marker.x, mz = d.marker.z;
    for (const u of [-2.6, 2.6]) { const g = new THREE.CylinderGeometry(0.07, 0.07, 2.6, 8); g.translate(mx + u, 1.3, mz); solid.add(M.steel, g); }
    solid.box(M.steel, mx - 3.15, mx + 3.15, 1.92, 3.08, mz - 0.07, mz + 0.07);
    const c = makeCanvas(768, 128);
    const owned = villaStore.owns(d.id);
    drawSign(c, d.id, owned);
    const tex = canvasTex(c);
    const smat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
    const faceDir = -d.dir; // the board faces the street
    const front = new THREE.Mesh(signGeo, smat), back = new THREE.Mesh(signGeo, smat);
    front.position.set(mx, 2.5, mz + faceDir * 0.09); back.position.set(mx, 2.5, mz - faceDir * 0.09);
    if (faceDir < 0) front.rotation.y = Math.PI; else back.rotation.y = Math.PI;
    group.add(front, back);
    const dm = new THREE.Mesh(diamondGeo, owned ? diamondMats.owned : diamondMats.avail);
    dm.scale.set(0.8, 1.25, 0.8);
    dm.position.set(mx, 4.2, mz);
    group.add(dm);
    diamonds.push({ mesh: dm, id: d.id, ph: d.id * 0.7 });
    signCanvases.set(d.id, { c, tex, mesh: front, owned });
    addCircleObs(mx - 2.6, mz, 0.12); addCircleObs(mx + 2.6, mz, 0.12);

    const rz = (u0: number, u1: number, v0: number, v1: number): Rect4 => [X(Math.min(u0, u1)), Math.min(Z(v0), Z(v1)), X(Math.max(u0, u1)), Math.max(Z(v0), Z(v1))];
    mapVillas.push({
      id: d.id, x: d.marker.x, z: d.marker.z, lot: rz(-LW, LW, 0, 80), house: rz(-gU, gU, 27, 52), pad: rz(-22, -12, -3, 24), spawn: d.spawn,
    });
  };
  VILLAS.forEach(buildVilla);

  /* ------------------------------------------------------------------ flush geometry to the scene */
  solid.build(group, true, true);
  flat.build(group, false, true, 1);
  emit.build(group, false, false);
  glow.build(group, false, false, 5);
  makePalms(group, palms);

  /* ------------------------------------------------------------------ ownership changes -> redraw boards, recolour diamonds */
  const refresh = () => {
    for (const d of VILLAS) {
      const s = signCanvases.get(d.id)!, owned = villaStore.owns(d.id);
      if (owned !== s.owned) { s.owned = owned; drawSign(s.c, d.id, owned); s.tex.needsUpdate = true; }
      const dm = diamonds.find((q) => q.id === d.id)!;
      dm.mesh.material = owned ? diamondMats.owned : diamondMats.avail;
    }
  };
  const unsub = villaStore.subscribe(refresh);

  const update = (e: VillaEnv) => {
    const { lamp: l, win, t } = e;
    VM.update(l, e.dayF);
    M.glass.emissiveIntensity = 0.04 + win * 0.95;
    M.warm.emissiveIntensity = 0.12 + l * 3.4;
    M.poolWater.emissiveIntensity = 0.12 + l * 1.25;
    M.lampHead.emissiveIntensity = l * 4 + 0.1;
    M.concrete.emissiveIntensity = l * 0.05;
    M.wall.emissiveIntensity = l * 0.045;
    G.warm.opacity = l * 0.55; G.pool.opacity = l * 0.5; G.street.opacity = l * 0.5;
    // furniture culling: interiors are built lazily when you get near and hidden again beyond 45 m (zero dynamic lights anywhere)
    if (e.px !== undefined && e.pz !== undefined) {
      for (const it of interiors) {
        const dx = Math.max(Math.abs(e.px - it.cx) - it.hx, 0), dz = Math.max(Math.abs(e.pz - it.cz) - it.hz, 0), dist = Math.hypot(dx, dz);
        if (dist < 45) {
          if (!it.group) { it.group = it.build(); group.add(it.group); }
          it.group.visible = true;
        } else if (it.group) it.group.visible = false;
      }
    }
    for (const d of diamonds) {
      d.mesh.rotation.y = t * 1.3 + d.ph;
      d.mesh.position.y = 4.2 + Math.sin(t * 1.8 + d.ph) * 0.18;
    }
  };

  const zoneAt = (x: number, z: number, onFoot: boolean): VillaDef | null => {
    for (const d of VILLAS) {
      const p = d.pad;
      if (Math.abs(x - p.x) < p.hw && Math.abs(z - p.z) < p.hd) return d;
      if (onFoot && Math.hypot(x - d.gate.x, z - d.gate.z) < 5) return d;
    }
    return null;
  };

  const layouts = VILLAS.map((d) => houseLayout(d));
  const floorH = (x: number, z: number, y: number): number | null => {
    for (let i = 0; i < VILLAS.length; i++) {
      const d = VILLAS[i];
      if (Math.abs(x - d.cx) > 75) continue;
      const v = (z - d.zf) * d.dir;
      if (v < 20 || v > 56) continue;
      const h = floorAt(layouts[i], x - d.cx, v, y);
      if (h !== null) return h;
    }
    return null;
  };
  const ceilH = (x: number, z: number, y: number): number => {
    for (let i = 0; i < VILLAS.length; i++) {
      const d = VILLAS[i];
      if (Math.abs(x - d.cx) > 75) continue;
      const v = (z - d.zf) * d.dir;
      if (v < 20 || v > 56) continue;
      const h = ceilAt(layouts[i], x - d.cx, v, y);
      if (h < 1e8) return h;
    }
    return 1e9;
  };

  const map: VillaMapData = {
    name: VD.name,
    bounds: [DX0, zN, DX1, zS],
    roads: [...roads, [-hw, pz1, hw, pz0]],
    discs,
    gate: { x: 0, z: VD.gateZ },
    villas: mapVillas,
  };
  return { update, map, zoneAt, floorH, ceilH, groundObs, upperObs, dispose: unsub };
}
