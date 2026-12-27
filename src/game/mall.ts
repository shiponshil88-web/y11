import { applySSS, GRASS_SSS, LEAF_SSS } from './sss';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CURB_H, MALL } from './config';
import { sdRoundBox, type Pt } from './geom';
import { mulberry32 } from './math';
import { glowTex, type MallMapData } from './shared';
import type { Obstacle } from './city';
import {
  marbleTex, limestoneTex, paverTex, driveTex, shopSignAtlas, mallSignTex, labelTex, displayTex,
} from './mallTex';

/**
 * EDENFALL GALLERIA - the enterable luxury mall on block (2,2).
 *
 * Collision is placed ONLY on: the outer walls / shop blocks (one solid box per shop unit, which includes the exterior wall
 * behind it) and the structural columns. The valet drive, the front plaza, the three wide glass doorways, the vestibules,
 * the side gates, every walkway and the whole central atrium (fountain included) are open ground.
 */

export interface MallEnv {
  t: number; // seconds
  dayF: number; // 0 night .. 1 full day
  lamp: number; // 0 day .. 1 night (street-lamp level)
  neon: number; // neon / sign glow level (0.2 day .. 3.2 night)
  hor: THREE.Color; // sky horizon colour (sunset glow)
}
export interface Mall {
  update: (env: MallEnv) => void;
  map: MallMapData;
}

/* ---- vertical layout */
const FY = CURB_H + 0.012; // marble / paver top (the sidewalk slab top is CURB_H)
const LV = [0, 8.7, 17.4]; // floor levels
const TA = 17.4; // tier A (podium) roof
const TOP = 26.1; // tier B / atrium roof
const TC = 33; // entrance tower
const SKY_Y = 27.2; // skylight glass height
const { x0: X0, x1: X1, z0: Z0, z1: Z1, ax0: AX0, ax1: AX1, az0: AZ0, az1: AZ1 } = MALL;
const FX = MALL.fountain.x, FZ = MALL.fountain.z;
// tier B (upper volume) footprint
const B = { x0: 35, x1: 165, z0: 65, z1: 158 };
const TOPG = 11.4, TOPS = 9.5; // lintel heights over the main / side doorways

type Face = { ax: 'x' | 'z'; c: number; dir: 1 | -1 };
interface Gap { a: number; b: number; top: number }

export function buildMall(root: THREE.Group, obstacles: Obstacle[], skyEnv: THREE.Texture | null): Mall {
  const rng = mulberry32(8080);
  const group = new THREE.Group();
  group.name = 'edenfall-galleria';
  root.add(group);

  /* ------------------------------------------------------------------ materials */
  const env = skyEnv;
  const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ envMap: env, ...o });
  const warm = new THREE.Color(0xffdca0);
  const limeMap = limestoneTex(), marMap = marbleTex();
  const dispTex = [0, 1, 2, 3].map(displayTex);
  const signAtlas = shopSignAtlas();

  const M = {
    lime: std({ map: limeMap, roughness: 0.8, envMapIntensity: 0.3, emissive: warm, emissiveIntensity: 0 }),
    column: std({ color: 0xf3ecdc, roughness: 0.28, metalness: 0.05, envMapIntensity: 0.6, emissive: warm, emissiveIntensity: 0 }),
    bronze: std({ color: 0x9a7a45, roughness: 0.32, metalness: 0.85, envMapIntensity: 1.1 }),
    gold: std({ color: 0xe0b457, roughness: 0.25, metalness: 0.95, envMapIntensity: 1.2, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 }),
    steel: std({ color: 0xdfe5ec, roughness: 0.3, metalness: 0.8, envMapIntensity: 1 }),
    glassExt: std({ color: 0x3b6f89, roughness: 0.07, metalness: 0.85, envMapIntensity: 1, emissive: warm, emissiveIntensity: 0.05 }),
    marble: new THREE.MeshPhysicalMaterial({
      map: marMap, color: 0xa39d8e, roughness: 0.16, metalness: 0, clearcoat: 0.7, clearcoatRoughness: 0.06, envMap: env, envMapIntensity: 0.5,
      emissive: 0xfff0d0, emissiveMap: marMap, emissiveIntensity: 0.02, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    }),
    plaza: std({ map: paverTex(), roughness: 0.55, envMapIntensity: 0.25, emissive: warm, emissiveIntensity: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }),
    drive: std({ map: driveTex(), roughness: 0.94, envMapIntensity: 0.08, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, side: THREE.DoubleSide }),
    lawn: std({ color: 0x2f6a3e, roughness: 1, envMapIntensity: 0.05, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -5 }),
    hedge: std({ color: 0x1f5a30, roughness: 1, envMapIntensity: 0.05 }),
    soil: std({ color: 0x2b1d12, roughness: 1, envMapIntensity: 0 }),
    trunk: std({ color: 0x6b4a2e, roughness: 0.95, envMapIntensity: 0.1 }),
    frondA: std({ color: 0x2f8a3a, roughness: 0.7, side: THREE.DoubleSide, envMapIntensity: 0.15, emissive: 0x3dff5a, emissiveIntensity: 0 }),
    frondB: std({ color: 0x45a84a, roughness: 0.7, side: THREE.DoubleSide, envMapIntensity: 0.15, emissive: 0x3dff5a, emissiveIntensity: 0 }),
    sofaA: std({ color: 0x1f5f6b, roughness: 0.85, envMapIntensity: 0.1 }),
    sofaB: std({ color: 0x7a2c3d, roughness: 0.85, envMapIntensity: 0.1 }),
    cushion: std({ color: 0xe9dcc2, roughness: 0.9, envMapIntensity: 0.1 }),
    rug: std({ color: 0xb59a6a, roughness: 1, envMapIntensity: 0, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }),
    tableTop: std({ color: 0xf4efe4, roughness: 0.2, metalness: 0.1, envMapIntensity: 0.8 }),
    chair: std({ color: 0x3a2a20, roughness: 0.6, envMapIntensity: 0.3 }),
    ledW: new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xffc46b, emissiveIntensity: 1 }),
    ledC: new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0x4fd8ff, emissiveIntensity: 1 }),
    ledM: new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xff5cd0, emissiveIntensity: 1 }),
    fix: new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xffe6b0, emissiveIntensity: 2 }),
    signs: std({ map: signAtlas, emissiveMap: signAtlas, emissive: 0xffffff, emissiveIntensity: 1, roughness: 0.4, envMapIntensity: 0.3 }),
    disp0: std({ map: dispTex[0], emissiveMap: dispTex[0], emissive: 0xffffff, emissiveIntensity: 1, roughness: 0.12, envMapIntensity: 0.4 }),
    disp1: std({ map: dispTex[1], emissiveMap: dispTex[1], emissive: 0xffffff, emissiveIntensity: 1, roughness: 0.12, envMapIntensity: 0.4 }),
    disp2: std({ map: dispTex[2], emissiveMap: dispTex[2], emissive: 0xffffff, emissiveIntensity: 1, roughness: 0.12, envMapIntensity: 0.4 }),
    disp3: std({ map: dispTex[3], emissiveMap: dispTex[3], emissive: 0xffffff, emissiveIntensity: 1, roughness: 0.12, envMapIntensity: 0.4 }),
    skyGlass: std({
      color: 0xd5eef7, transparent: true, opacity: 0.2, roughness: 0.04, metalness: 0.1, envMapIntensity: 0.5,
      depthWrite: false, side: THREE.DoubleSide, emissive: 0xbfe8f8, emissiveIntensity: 0.12,
    }),
    rail: std({ color: 0xdff3ff, transparent: true, opacity: 0.2, roughness: 0.05, metalness: 0.3, envMapIntensity: 0.8, depthWrite: false, side: THREE.DoubleSide }),
    poolW: new THREE.MeshBasicMaterial({
      map: glowTex, color: 0xffc77a, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12,
    }),
    poolC: new THREE.MeshBasicMaterial({
      map: glowTex, color: 0x5fd4ff, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12,
    }),
  };
  applySSS(M.lawn, GRASS_SSS);
  for (const m of [M.hedge, M.frondA, M.frondB]) applySSS(m, LEAF_SSS);
  const mainSignMat = std({ map: mallSignTex(), emissiveMap: mallSignTex(), emissive: 0xffffff, emissiveIntensity: 1, roughness: 0.4, envMapIntensity: 0.2 });
  const pylonMat = std({ map: labelTex(['EDENFALL', 'GALLERIA'], 512, 300), emissive: 0xffffff, emissiveIntensity: 1, roughness: 0.4, envMapIntensity: 0.2 });
  pylonMat.emissiveMap = pylonMat.map;
  const valetMat = std({ map: labelTex(['VALET'], 256, 110, '#ffe29a'), emissive: 0xffffff, emissiveIntensity: 1, roughness: 0.4, envMapIntensity: 0.2 });
  valetMat.emissiveMap = valetMat.map;
  const dropMat = std({ map: labelTex(['VALET  ·  DROP-OFF'], 1024, 100, '#ffe29a'), emissive: 0xffffff, emissiveIntensity: 1, roughness: 0.4, envMapIntensity: 0.2 });
  dropMat.emissiveMap = dropMat.map;
  const glowSigns = [mainSignMat, pylonMat, valetMat, dropMat];

  /* bin name -> [material, castShadow, receiveShadow, renderOrder] */
  const DEF: Record<string, [THREE.Material, boolean, boolean, number]> = {
    lime: [M.lime, true, true, 0], column: [M.column, true, true, 0], bronze: [M.bronze, true, true, 0], gold: [M.gold, false, true, 0],
    steel: [M.steel, true, false, 0], glassExt: [M.glassExt, false, true, 0], marble: [M.marble, true, true, 0], plaza: [M.plaza, false, true, 0],
    drive: [M.drive, false, true, 0], lawn: [M.lawn, false, true, 0], hedge: [M.hedge, true, true, 0], soil: [M.soil, false, true, 0],
    trunk: [M.trunk, true, true, 0], frondA: [M.frondA, true, false, 0], frondB: [M.frondB, true, false, 0], sofaA: [M.sofaA, true, true, 0],
    sofaB: [M.sofaB, true, true, 0], cushion: [M.cushion, true, true, 0], rug: [M.rug, false, true, 0], tableTop: [M.tableTop, true, true, 0],
    chair: [M.chair, true, true, 0], ledW: [M.ledW, false, false, 0], ledC: [M.ledC, false, false, 0], ledM: [M.ledM, false, false, 0],
    fix: [M.fix, false, false, 0], signs: [M.signs, false, false, 0], disp0: [M.disp0, false, false, 0], disp1: [M.disp1, false, false, 0],
    disp2: [M.disp2, false, false, 0], disp3: [M.disp3, false, false, 0], skyGlass: [M.skyGlass, false, false, 6], rail: [M.rail, false, false, 6],
    poolW: [M.poolW, false, false, 5], poolC: [M.poolC, false, false, 5],
    mainSign: [mainSignMat, false, false, 0], pylon: [pylonMat, false, false, 0], valet: [valetMat, false, false, 0], drop: [dropMat, false, false, 0],
  };

  /* ------------------------------------------------------------------ geometry helpers */
  const bins: Record<string, THREE.BufferGeometry[]> = {};
  const L = (bin: string, ...gs: THREE.BufferGeometry[]) => { (bins[bin] ??= []).push(...gs); };
  const m4 = new THREE.Matrix4(), eul = new THREE.Euler();
  const xf = (g: THREE.BufferGeometry, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
    eul.set(rx, ry, rz, 'YXZ');
    m4.makeRotationFromEuler(eul);
    m4.setPosition(x, y, z);
    g.applyMatrix4(m4);
    return g;
  };
  /** axis-aligned box, base at y0, with optional world-scale (tile metres) UVs */
  const box = (w: number, h: number, d: number, x: number, y0: number, z: number, tile = 0) => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (tile > 0) {
      const uv = g.attributes.uv as THREE.BufferAttribute;
      for (let k = 0; k < 24; k++) {
        const f = k >> 2;
        const su = f < 2 ? d : w, sv = f < 2 ? h : f < 4 ? d : h;
        uv.setXY(k, (uv.getX(k) * su) / tile, (uv.getY(k) * sv) / tile);
      }
    }
    g.translate(x, y0 + h / 2, z);
    return g;
  };
  const cyl = (rt: number, rb: number, h: number, x: number, y0: number, z: number, seg = 16, open = false) => {
    const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, open);
    g.translate(x, y0 + h / 2, z);
    return g;
  };
  /** flat horizontal quad (normal +y) */
  const flat = (w: number, d: number, x: number, y: number, z: number, tile = 0) => {
    const g = new THREE.PlaneGeometry(w, d);
    g.rotateX(-Math.PI / 2);
    if (tile > 0) {
      const uv = g.attributes.uv as THREE.BufferAttribute;
      for (let k = 0; k < uv.count; k++) uv.setXY(k, (uv.getX(k) * w) / tile, (uv.getY(k) * d) / tile);
    }
    g.translate(x, y, z);
    return g;
  };
  /** vertical plane on a wall face (normal = face direction); `along` = position along the wall, yc = centre height */
  const facePlane = (w: number, h: number, f: Face, c: number, along: number, yc: number) => {
    const g = new THREE.PlaneGeometry(w, h);
    if (f.ax === 'z') { if (f.dir < 0) g.rotateY(Math.PI); g.translate(along, yc, c); }
    else { g.rotateY(f.dir > 0 ? Math.PI / 2 : -Math.PI / 2); g.translate(c, yc, along); }
    return g;
  };
  /** box lying against a wall face: spans [a0,a1] along the wall, [y0,y1] in height, `depth` thick, starting `off` out from the face */
  const fbox = (f: Face, a0: number, a1: number, y0: number, y1: number, depth: number, off: number, tile = 0) => {
    const w = a1 - a0, mid = (a0 + a1) / 2, cc = f.c + f.dir * (off + depth / 2);
    return f.ax === 'z' ? box(w, y1 - y0, depth, mid, y0, cc, tile) : box(depth, y1 - y0, w, cc, y0, mid, tile);
  };
  const ledBin = (i: number) => (['ledW', 'ledC', 'ledM'][((i % 3) + 3) % 3]);
  /** flat ribbon along a polyline (normal +y) */
  const ribbon = (pts: Pt[], hw: number, y: number, tile: number) => {
    const n = pts.length, pos: number[] = [], uv: number[] = [], nor: number[] = [], idx: number[] = [];
    let len = 0;
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
      let tx = b[0] - a[0], tz = b[1] - a[1];
      const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
      const nx = -tz, nz = tx;
      if (i > 0) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      pos.push(pts[i][0] + nx * hw, y, pts[i][1] + nz * hw, pts[i][0] - nx * hw, y, pts[i][1] - nz * hw);
      uv.push(0, len / tile, (2 * hw) / tile, len / tile);
      nor.push(0, 1, 0, 0, 1, 0);
      if (i < n - 1) { const k = i * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    return g;
  };
  const offsetPts = (pts: Pt[], off: number): Pt[] => pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let tx = b[0] - a[0], tz = b[1] - a[1];
    const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    return [p[0] - tz * off, p[1] + tx * off] as Pt;
  });
  const bez = (p0: Pt, p1: Pt, p2: Pt, p3: Pt, n: number): Pt[] => {
    const out: Pt[] = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, u = 1 - t;
      out.push([
        u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
        u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
      ]);
    }
    return out;
  };
  /** rotate a set of local-space geometries by yaw and place them at (x, y0, z) */
  const put = (bin: string, gs: THREE.BufferGeometry[], x: number, z: number, yaw: number, y0 = FY) => {
    for (const g of gs) { g.rotateY(yaw); g.translate(x, y0, z); }
    L(bin, ...gs);
  };

  /* ------------------------------------------------------------------ collision (walls, shop blocks, columns ONLY) */
  const solid = (x0: number, x1: number, z0: number, z1: number) => {
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, hx = (x1 - x0) / 2, hz = (z1 - z0) / 2;
    obstacles.push({ minx: x0, maxx: x1, minz: z0, maxz: z1, sd: (x, z) => sdRoundBox(x, z, cx, cz, hx, hz, 0) });
  };
  const pillar = (x: number, z: number, r: number) => {
    obstacles.push({ minx: x - r, maxx: x + r, minz: z - r, maxz: z + r, sd: (px, pz) => Math.hypot(px - x, pz - z) - r });
  };

  /* ------------------------------------------------------------------ shop units / massing */
  // gaps through the perimeter shop band (open doorways) - NO collision there
  const DOOR_MAIN = MALL.doors[0], DOOR_W = MALL.doors[1], DOOR_E = MALL.doors[2];
  const gm = { a: DOOR_MAIN.x - DOOR_MAIN.w / 2, b: DOOR_MAIN.x + DOOR_MAIN.w / 2 }; // 93..107
  const gw = { a: DOOR_W.x - DOOR_W.w / 2, b: DOOR_W.x + DOOR_W.w / 2 }; // 56..64
  const ge = { a: DOOR_E.x - DOOR_E.w / 2, b: DOOR_E.x + DOOR_E.w / 2 }; // 136..144
  const GZ: [number, number] = [107, 115]; // west / east side-gate corridor (z range)
  type Unit = [number, number, number, number]; // x0, x1, z0, z1
  const units: Unit[] = [
    // front band (z0..74)
    [X0, gw.a, Z0, AZ0], [gw.b, gm.a, Z0, AZ0], [gm.b, ge.a, Z0, AZ0], [ge.b, X1, Z0, AZ0],
    // west / east bands
    [X0, AX0, AZ0, GZ[0]], [X0, AX0, GZ[1], AZ1], [AX1, X1, AZ0, GZ[0]], [AX1, X1, GZ[1], AZ1],
    // back band (z1)
    [X0, 78, AZ1, Z1], [78, 122, AZ1, Z1], [122, X1, AZ1, Z1],
  ];
  /** limestone mass of one volume (tier A podium + tier B upper volume), base at yb */
  const mass = (x0: number, x1: number, z0: number, z1: number, yb: number) => {
    L('lime', box(x1 - x0, TA - yb, z1 - z0, (x0 + x1) / 2, yb, (z0 + z1) / 2, 4));
    const bx0 = Math.max(x0, B.x0), bx1 = Math.min(x1, B.x1), bz0 = Math.max(z0, B.z0), bz1 = Math.min(z1, B.z1);
    if (bx1 > bx0 + 0.01 && bz1 > bz0 + 0.01) L('lime', box(bx1 - bx0, TOP - TA, bz1 - bz0, (bx0 + bx1) / 2, TA, (bz0 + bz1) / 2, 4));
  };
  for (const [x0, x1, z0, z1] of units) { mass(x0, x1, z0, z1, 0); solid(x0, x1, z0, z1); }
  // lintels over the open doorways (overhead only)
  mass(gw.a, gw.b, Z0, AZ0, TOPS); mass(gm.a, gm.b, Z0, AZ0, TOPG); mass(ge.a, ge.b, Z0, AZ0, TOPS);
  mass(X0, AX0, GZ[0], GZ[1], TOPS); mass(AX1, X1, GZ[0], GZ[1], TOPS);
  // entrance tower (tier C)
  L('lime', box(36, TC - TA, 12, 100, TA, 68, 4));

  /* ------------------------------------------------------------------ facade builder: glass curtain wall + limestone fins + LED slab bands */
  const facade = (f: Face, a0: number, a1: number, y0: number, y1: number, gaps: Gap[], levels: number[], ledShift: number) => {
    const sorted = [...gaps].sort((p, q) => p.a - q.a);
    const spans: { s: number; e: number; yb: number }[] = [];
    let cur = a0;
    for (const g of sorted) {
      if (g.a > cur + 0.01) spans.push({ s: cur, e: g.a, yb: y0 });
      spans.push({ s: g.a, e: g.b, yb: g.top });
      cur = g.b;
    }
    if (a1 > cur + 0.01) spans.push({ s: cur, e: a1, yb: y0 });
    for (const sp of spans) L('glassExt', fbox(f, sp.s, sp.e, sp.yb, y1, 0.25, 0.02));
    // vertical limestone fins
    const n = Math.max(1, Math.round((a1 - a0) / 6));
    for (let k = 0; k <= n; k++) {
      const a = a0 + (k * (a1 - a0)) / n;
      const gp = sorted.find((g) => a > g.a + 0.4 && a < g.b - 0.4);
      L('lime', fbox(f, a - 0.45, a + 0.45, gp ? gp.top : y0, y1, 1.0, 0, 4));
    }
    // floor slab bands with a glowing LED edge
    levels.forEach((ly, li) => {
      if (ly <= y0 + 0.5 || ly >= y1 - 0.5) return;
      for (const sp of spans) {
        if (ly < sp.yb + 0.3) continue;
        L('lime', fbox(f, sp.s, sp.e, ly - 0.35, ly + 0.35, 1.5, 0, 4));
        L(ledBin(li + ledShift), fbox(f, sp.s + 0.2, sp.e - 0.2, ly - 0.55, ly - 0.35, 0.2, 1.4));
      }
    });
    // parapet + LED cove
    L('lime', fbox(f, a0, a1, y1, y1 + 0.9, 1.1, 0, 4));
    L(ledBin(ledShift), fbox(f, a0 + 0.3, a1 - 0.3, y1 - 0.75, y1 - 0.55, 0.2, 1.05));
    // door portals: bronze posts + header, transom mullions
    for (const g of sorted) {
      L('bronze', fbox(f, g.a, g.a + 0.5, y0, g.top, 1.2, 0), fbox(f, g.b - 0.5, g.b, y0, g.top, 1.2, 0), fbox(f, g.a, g.b, g.top - 0.6, g.top, 1.2, 0));
      L('ledW', fbox(f, g.a + 0.5, g.b - 0.5, g.top - 0.8, g.top - 0.65, 0.12, 0.5));
      for (let a = g.a + 2; a < g.b - 1; a += 2) L('bronze', fbox(f, a - 0.05, a + 0.05, g.top, y1, 0.3, 0.05));
    }
  };

  const FRONT: Face = { ax: 'z', c: Z0, dir: -1 };
  facade(FRONT, X0, X1, 0, TA, [
    { a: gw.a, b: gw.b, top: TOPS }, { a: gm.a, b: gm.b, top: TOPG }, { a: ge.a, b: ge.b, top: TOPS },
  ], [LV[1]], 0);
  facade({ ax: 'x', c: X0, dir: -1 }, Z0, Z1, 0, TA, [{ a: GZ[0], b: GZ[1], top: TOPS }], [LV[1]], 1);
  facade({ ax: 'x', c: X1, dir: 1 }, Z0, Z1, 0, TA, [{ a: GZ[0], b: GZ[1], top: TOPS }], [LV[1]], 1);
  facade({ ax: 'z', c: Z1, dir: 1 }, X0, X1, 0, TA, [], [LV[1]], 2);
  facade({ ax: 'z', c: B.z0, dir: -1 }, B.x0, B.x1, TA, TOP, [], [], 1);
  facade({ ax: 'x', c: B.x0, dir: -1 }, B.z0, B.z1, TA, TOP, [], [], 2);
  facade({ ax: 'x', c: B.x1, dir: 1 }, B.z0, B.z1, TA, TOP, [], [], 2);
  facade({ ax: 'z', c: B.z1, dir: 1 }, B.x0, B.x1, TA, TOP, [], [], 0);
  facade({ ax: 'z', c: 62, dir: -1 }, 82, 118, TA, TC, [], [], 0);
  facade({ ax: 'x', c: 82, dir: -1 }, 62, 65, TA, TC, [], [], 0);
  facade({ ax: 'x', c: 118, dir: 1 }, 62, 65, TA, TC, [], [], 0);
  // grand entrance sign on the tower + glowing frame
  L('mainSign', facePlane(32, 4, { ax: 'z', c: 62, dir: -1 }, 61.55, 100, 29.4));
  L('bronze', box(33.4, 5.4, 0.5, 100, 26.7, 61.3));
  L('ledW', box(33.8, 0.18, 0.3, 100, 26.45, 61.2), box(33.8, 0.18, 0.3, 100, 32.2, 61.2));
  for (const sx of [-1, 1]) L('ledC', box(0.18, 5.4, 0.3, 100 + sx * 16.9, 26.7, 61.2));
  // vertical LED blades on the tower corners and above the doors
  for (const sx of [-1, 1]) { L('ledM', box(0.35, TC - TA - 0.5, 0.35, 100 + sx * 18.2, TA + 0.2, 61.8)); }

  /* ---- porte-cochere over the main entrance (2 slim columns: structural, solid) */
  L('lime', box(46, 0.8, 11.2, 100, 11.5, 52.4, 4));
  L('bronze', box(46.4, 0.35, 0.5, 100, 11.5, 46.8));
  L('ledW', box(46, 0.14, 0.2, 100, 11.3, 46.9), box(46, 0.14, 0.2, 100, 11.3, 57.4));
  for (let x = 80; x <= 120; x += 5) for (const z of [49.5, 55]) L('fix', cyl(0.2, 0.2, 0.05, x, 11.45, z, 10));
  L('drop', facePlane(16, 1.55, { ax: 'z', c: 46.5, dir: -1 }, 46.45, 100, 12.55));
  L('bronze', box(16.6, 1.9, 0.3, 100, 11.6, 46.7));
  for (const sx of [-1, 1]) {
    L('column', cyl(0.55, 0.62, 11.5, 100 + sx * 21, FY, 51.2, 20));
    L('ledW', cyl(0.68, 0.68, 0.14, 100 + sx * 21, 0.5, 51.2, 20), cyl(0.68, 0.68, 0.14, 100 + sx * 21, 9.5, 51.2, 20));
    L('poolW', flat(7, 7, 100 + sx * 21, FY + 0.012, 51.2));
    pillar(100 + sx * 21, 51.2, 0.62);
  }
  // pavement glow in front of the doors
  L('poolW', flat(46, 16, 100, FY + 0.012, 52), flat(22, 12, 60, FY + 0.012, 52), flat(22, 12, 140, FY + 0.012, 52));

  /* ------------------------------------------------------------------ ground: marble, plaza, valet drive, lawn */
  // marble: atrium + vestibules + side gates
  L('marble', flat(AX1 - AX0, AZ1 - AZ0, (AX0 + AX1) / 2, FY, (AZ0 + AZ1) / 2, 8));
  for (const g of [gw, gm, ge]) L('marble', flat(g.b - g.a, AZ0 - Z0 + 0.02, (g.a + g.b) / 2, FY, (Z0 + AZ0) / 2, 8));
  L('marble', flat(AX0 - X0, GZ[1] - GZ[0], (X0 + AX0) / 2, FY, (GZ[0] + GZ[1]) / 2, 8), flat(X1 - AX1, GZ[1] - GZ[0], (AX1 + X1) / 2, FY, (GZ[0] + GZ[1]) / 2, 8));
  // front plaza (travertine)
  L('plaza', flat(X1 - X0, Z0 - MALL.plazaZ0, (X0 + X1) / 2, FY, (Z0 + MALL.plazaZ0) / 2, 4));
  // west / east gate aprons
  L('plaza', flat(6, GZ[1] - GZ[0], X0 - 3, FY, (GZ[0] + GZ[1]) / 2, 4), flat(6, GZ[1] - GZ[0], X1 + 3, FY, (GZ[0] + GZ[1]) / 2, 4));
  // valet drive: leaves the avenue's outer lane to the right, runs past the doors and rejoins the avenue
  const DZ = MALL.driveZ, DHW = 5;
  const entry = bez([24, 13.05], [25, 30], [42, DZ], [68, DZ], 22);
  const exit = bez([132, DZ], [158, DZ], [175, 30], [176, 13.05], 22);
  const path: Pt[] = [...entry, [84, DZ], [100, DZ], [116, DZ], ...exit];
  L('drive', ribbon(path, DHW, FY, 4));
  L('lime', ribbon(offsetPts(path, DHW + 0.35), 0.35, FY + 0.05, 4), ribbon(offsetPts(path, -DHW - 0.35), 0.35, FY + 0.05, 4));
  L('ledW', ribbon(offsetPts(path, DHW + 0.35), 0.06, FY + 0.1, 4), ribbon(offsetPts(path, -DHW - 0.35), 0.06, FY + 0.1, 4));
  // dashed gold centre line + stop bar in front of the doors
  for (let x = 70; x < 130; x += 6) L('gold', flat(2.6, 0.18, x + 1.3, FY + 0.016, DZ));
  L('gold', flat(0.35, 4.6, 94, FY + 0.016, DZ - 0.1), flat(0.35, 4.6, 106, FY + 0.016, DZ - 0.1));
  // landscaped island between the avenue and the drive
  L('lawn', flat(76, 14, 100, FY + 0.01, 25));
  for (const [x, z, w, d] of [[100, 17.8, 76.8, 0.7], [100, 32.2, 76.8, 0.7], [62.2, 25, 0.7, 15], [137.8, 25, 0.7, 15]] as number[][]) L('lime', box(w, 0.35, d, x, FY, z, 4));
  for (let x = 66; x <= 134; x += 4) L('hedge', box(3, 0.7, 1.2, x, FY, 29.5));
  // monument pylons
  for (const px of [72, 128]) {
    L('lime', box(7.4, 0.5, 1.8, px, FY, 25, 4), box(6.4, 5.6, 0.9, px, FY + 0.5, 25, 4));
    L('pylon', facePlane(5.6, 3.3, { ax: 'z', c: 24.5, dir: -1 }, 24.5 - 0.02, px, FY + 3.4), facePlane(5.6, 3.3, { ax: 'z', c: 25.5, dir: 1 }, 25.5 + 0.02, px, FY + 3.4));
    L('ledW', box(6.6, 0.16, 1.1, px, FY + 6.1, 25), box(6.6, 0.16, 1.1, px, FY + 0.4, 25));
    L('ledC', box(0.16, 5.6, 1.1, px - 3.2, FY + 0.5, 25), box(0.16, 5.6, 1.1, px + 3.2, FY + 0.5, 25));
    L('poolW', flat(14, 8, px, FY + 0.03, 25));
  }
  // valet kiosk on the plaza
  {
    const kx = 62, kz = 52;
    L('lime', box(3.4, 2.6, 2.4, kx, FY, kz, 4));
    L('glassExt', box(2.6, 1.5, 0.1, kx, FY + 0.7, kz - 1.24));
    L('bronze', box(4.2, 0.2, 3.2, kx, FY + 2.6, kz));
    L('valet', facePlane(2.6, 1.1, { ax: 'z', c: kz - 1.2, dir: -1 }, kz - 1.65, kx, FY + 3.3));
    L('bronze', box(2.9, 1.5, 0.15, kx, FY + 2.8, kz - 1.62));
    L('ledW', box(4.2, 0.1, 0.1, kx, FY + 2.55, kz - 1.62));
    L('poolW', flat(9, 8, kx, FY + 0.03, kz));
  }
  // lamp standards along the front plaza
  for (const x of [40, 52, 148, 160]) {
    L('steel', cyl(0.1, 0.14, 5.2, x, FY, 55.4, 8));
    L('fix', new THREE.SphereGeometry(0.34, 10, 8).translate(x, FY + 5.4, 55.4));
    L('poolW', flat(9, 9, x, FY + 0.03, 55.4));
  }

  /* ------------------------------------------------------------------ palms + planters */
  const palm = (x: number, z: number, s: number, y0 = FY) => {
    const h = 6.2 * s, lean = (rng() - 0.5) * 0.16, yaw0 = rng() * 6.28;
    const tr = new THREE.CylinderGeometry(0.15 * s, 0.28 * s, h, 8);
    tr.translate(0, h / 2, 0);
    xf(tr, x, y0, z, 0, yaw0, lean);
    L('trunk', tr);
    const ox = -Math.sin(lean) * h, oy = Math.cos(lean) * h;
    const cx = x + ox * Math.cos(yaw0), cz = z - ox * Math.sin(yaw0), cy = y0 + oy;
    for (let k = 0; k < 11; k++) {
      const yaw = (k / 11) * Math.PI * 2 + rng() * 0.4;
      const L1 = 1.6 * s, a1 = 0.32 + rng() * 0.12, L2 = (1.8 + rng() * 0.5) * s, a2 = -0.55 - rng() * 0.25;
      const g1 = new THREE.BoxGeometry(L1, 0.04, 0.5 * s); g1.translate(L1 / 2, 0, 0); xf(g1, cx, cy, cz, 0, yaw, a1);
      const g2 = new THREE.BoxGeometry(L2, 0.04, 0.38 * s); g2.translate(L2 / 2, 0, 0);
      const e1x = Math.cos(a1) * L1, e1y = Math.sin(a1) * L1;
      xf(g2, cx + e1x * Math.cos(yaw), cy + e1y, cz - e1x * Math.sin(yaw), 0, yaw, a2);
      L(k % 2 ? 'frondA' : 'frondB', g1, g2);
    }
  };
  const planter = (x: number, z: number, r = 1.4, s = 1.1) => {
    L('lime', cyl(r, r + 0.12, 0.9, x, FY, z, 20));
    L('soil', cyl(r - 0.12, r - 0.12, 0.06, x, FY + 0.88, z, 16));
    L('gold', cyl(r + 0.14, r + 0.14, 0.08, x, FY + 0.72, z, 20));
    palm(x, z, s, FY + 0.9);
  };
  // plaza + island palms
  for (const x of [36, 80, 120, 164]) { planter(x, 52); L('poolW', flat(8, 8, x, FY + 0.03, 52)); }
  for (const x of [84, 92, 108, 116]) planter(x, 22, 1.1, 1.0);
  for (const x of [66, 134]) palm(x, 22.5, 1.1);

  /* ------------------------------------------------------------------ interior: columns, balconies, storefronts */
  // balconies (levels 2 and 3), glowing LED soffits + glass railings
  for (let li = 1; li <= 2; li++) {
    const ly = LV[li], t = 0.5, dep = 4.5;
    L('marble',
      box(AX1 - AX0, t, dep, (AX0 + AX1) / 2, ly - t, AZ0 + dep / 2, 8),
      box(AX1 - AX0, t, dep, (AX0 + AX1) / 2, ly - t, AZ1 - dep / 2, 8),
      box(dep, t, AZ1 - AZ0 - 2 * dep, AX0 + dep / 2, ly - t, (AZ0 + AZ1) / 2, 8),
      box(dep, t, AZ1 - AZ0 - 2 * dep, AX1 - dep / 2, ly - t, (AZ0 + AZ1) / 2, 8));
    const ex0 = AX0 + dep, ex1 = AX1 - dep, ez0 = AZ0 + dep, ez1 = AZ1 - dep; // inner (open) edge of the ring
    const col = ledBin(li);
    L(col, box(ex1 - ex0 + 0.2, 0.16, 0.2, (ex0 + ex1) / 2, ly - t - 0.12, ez0), box(ex1 - ex0 + 0.2, 0.16, 0.2, (ex0 + ex1) / 2, ly - t - 0.12, ez1),
      box(0.2, 0.16, ez1 - ez0, ex0, ly - t - 0.12, (ez0 + ez1) / 2), box(0.2, 0.16, ez1 - ez0, ex1, ly - t - 0.12, (ez0 + ez1) / 2));
    // glass rails + steel handrail
    L('rail', box(ex1 - ex0, 1.1, 0.05, (ex0 + ex1) / 2, ly, ez0 + 0.1), box(ex1 - ex0, 1.1, 0.05, (ex0 + ex1) / 2, ly, ez1 - 0.1),
      box(0.05, 1.1, ez1 - ez0 - 0.2, ex0 + 0.1, ly, (ez0 + ez1) / 2), box(0.05, 1.1, ez1 - ez0 - 0.2, ex1 - 0.1, ly, (ez0 + ez1) / 2));
    L('steel', box(ex1 - ex0, 0.07, 0.1, (ex0 + ex1) / 2, ly + 1.1, ez0 + 0.1), box(ex1 - ex0, 0.07, 0.1, (ex0 + ex1) / 2, ly + 1.1, ez1 - 0.1),
      box(0.1, 0.07, ez1 - ez0 - 0.2, ex0 + 0.1, ly + 1.1, (ez0 + ez1) / 2), box(0.1, 0.07, ez1 - ez0 - 0.2, ex1 - 0.1, ly + 1.1, (ez0 + ez1) / 2));
    // under-balcony downlights
    for (let a = AX0 + 4; a < AX1 - 3; a += 5) L('fix', cyl(0.2, 0.2, 0.05, a, ly - t - 0.05, AZ0 + 2.2, 10), cyl(0.2, 0.2, 0.05, a, ly - t - 0.05, AZ1 - 2.2, 10));
    for (let a = AZ0 + 8; a < AZ1 - 7; a += 5) L('fix', cyl(0.2, 0.2, 0.05, AX0 + 2.2, ly - t - 0.05, a, 10), cyl(0.2, 0.2, 0.05, AX1 - 2.2, ly - t - 0.05, a, 10));
  }
  // under-balcony glow on the ground walkway
  L('poolW', flat(AX1 - AX0, 6, 100, FY + 0.03, AZ0 + 2.8), flat(AX1 - AX0, 6, 100, FY + 0.03, AZ1 - 2.8),
    flat(6, AZ1 - AZ0 - 12, AX0 + 2.8, FY + 0.03, (AZ0 + AZ1) / 2), flat(6, AZ1 - AZ0 - 12, AX1 - 2.8, FY + 0.03, (AZ0 + AZ1) / 2));

  // structural columns (solid)
  const cols: [number, number][] = [
    [AX0 + 3.8, AZ0 + 3.8], [AX1 - 3.8, AZ0 + 3.8], [AX0 + 3.8, AZ1 - 3.8], [AX1 - 3.8, AZ1 - 3.8],
    ...[75, 87.5, 112.5, 125].map((x) => [x, AZ0 + 3.8] as [number, number]),
    ...[62.5, 75, 87.5, 100, 112.5, 125, 137.5].map((x) => [x, AZ1 - 3.8] as [number, number]),
    ...[89.5, 100.5, 122.5, 133.5].flatMap((z) => [[AX0 + 3.8, z], [AX1 - 3.8, z]] as [number, number][]),
  ];
  for (const [x, z] of cols) {
    L('column', cyl(0.7, 0.78, TOP - FY, x, FY, z, 24));
    for (const ly of LV) L(ledBin(ly > 10 ? 1 : 0), cyl(0.8, 0.8, 0.12, x, ly + 0.35, z, 24));
    L('gold', cyl(0.86, 0.86, 0.3, x, FY, z, 24), cyl(0.82, 0.82, 0.22, x, TOP - 0.5, z, 24));
    L('poolW', flat(6, 6, x, FY + 0.03, z));
    pillar(x, z, 0.82);
  }

  /* ---- storefronts */
  let bay = 0;
  const shopfront = (f: Face, a0: number, a1: number, fl: number, cat: number, nameIdx: number) => {
    const W = a1 - a0, mid = (a0 + a1) / 2;
    // bronze frame
    L('bronze', fbox(f, a0 + 0.35, a1 - 0.35, fl + 0.3, fl + 0.55, 0.4, 0), fbox(f, a0 + 0.35, a1 - 0.35, fl + 5.3, fl + 5.55, 0.4, 0),
      fbox(f, a0 + 0.35, a0 + 0.6, fl + 0.3, fl + 5.55, 0.4, 0), fbox(f, a1 - 0.6, a1 - 0.35, fl + 0.3, fl + 5.55, 0.4, 0),
      fbox(f, mid - 0.06, mid + 0.06, fl + 0.55, fl + 5.3, 0.3, 0));
    // lit display
    const dw = W - 1.2;
    const dp = facePlane(dw, 4.75, f, f.c + f.dir * 0.12, mid, fl + 0.55 + 2.375);
    const uv = dp.attributes.uv as THREE.BufferAttribute;
    for (let k = 0; k < uv.count; k++) uv.setX(k, uv.getX(k) * (dw / 5));
    L(`disp${cat}`, dp);
    // sign (atlas cell: 2 columns x 8 rows)
    const sw = Math.min(W - 2.4, 9.6), sh = sw / 8;
    const sg = facePlane(sw, sh, f, f.c + f.dir * 0.3, mid, fl + 6.45);
    const su = sg.attributes.uv as THREE.BufferAttribute;
    const col = nameIdx % 2, row = Math.floor(nameIdx / 2);
    for (let k = 0; k < su.count; k++) su.setXY(k, su.getX(k) * 0.5 + col * 0.5, su.getY(k) / 8 + (7 - row) / 8);
    L('signs', sg);
    L('bronze', fbox(f, mid - sw / 2 - 0.2, mid + sw / 2 + 0.2, fl + 6.45 - sh / 2 - 0.2, fl + 6.45 + sh / 2 + 0.2, 0.25, 0.04));
    // warm spot fixtures + cove
    for (let a = a0 + 1.6; a < a1 - 1; a += 2.8) L('fix', fbox(f, a - 0.15, a + 0.15, fl + 7.45, fl + 7.6, 0.45, 0));
    L(ledBin(cat), fbox(f, a0 + 0.2, a1 - 0.2, fl + 7.95, fl + 8.08, 0.15, 0));
    if (fl === 0) L('poolW', (() => { const g = flat(W + 2, 6, 0, FY + 0.03, 0); return xf(g, f.ax === 'z' ? mid : f.c + f.dir * 2.4, 0, f.ax === 'z' ? f.c + f.dir * 2.4 : mid, 0, f.ax === 'x' ? Math.PI / 2 : 0, 0); })());
  };
  const bays = (f: Face, a0: number, a1: number, levels: number[], target = 10, forceCat = -1) => {
    const n = Math.max(1, Math.round((a1 - a0) / target)), bw = (a1 - a0) / n;
    for (let i = 0; i < n; i++) {
      levels.forEach((fl, li) => {
        const cat = forceCat >= 0 && li === 0 ? forceCat : (bay + li * 2) % 4;
        shopfront(f, a0 + i * bw, a0 + (i + 1) * bw, fl, cat, cat * 4 + ((bay + li) % 4));
      });
      bay++;
    }
  };
  const ALL = [LV[0], LV[1], LV[2]];
  // atrium faces: west / east / front (either side of the main vestibule) / back (coffee lounge in the middle)
  bays({ ax: 'x', c: AX0, dir: 1 }, AZ0 + 0.0, GZ[0] - 0.0, ALL); bays({ ax: 'x', c: AX0, dir: 1 }, GZ[1], AZ1, ALL);
  bays({ ax: 'x', c: AX1, dir: -1 }, AZ0, GZ[0], ALL); bays({ ax: 'x', c: AX1, dir: -1 }, GZ[1], AZ1, ALL);
  bays({ ax: 'z', c: AZ0, dir: 1 }, AX0, gm.a, ALL, 11.5); bays({ ax: 'z', c: AZ0, dir: 1 }, gm.b, AX1, ALL, 11.5);
  bays({ ax: 'z', c: AZ1, dir: -1 }, AX0, 78, ALL, 10.7); bays({ ax: 'z', c: AZ1, dir: -1 }, 78, 122, ALL, 11, 3); bays({ ax: 'z', c: AZ1, dir: -1 }, 122, AX1, ALL, 10.7);
  // vestibule / side-gate corridor walls (ground level)
  const G0 = [LV[0]];
  for (const g of [gw, gm, ge]) {
    bays({ ax: 'x', c: g.a, dir: 1 }, Z0 + 1.2, AZ0 - 0.5, G0, 14);
    bays({ ax: 'x', c: g.b, dir: -1 }, Z0 + 1.2, AZ0 - 0.5, G0, 14);
  }
  bays({ ax: 'z', c: GZ[0], dir: 1 }, X0 + 1.5, AX0 - 0.5, G0, 14); bays({ ax: 'z', c: GZ[1], dir: -1 }, X0 + 1.5, AX0 - 0.5, G0, 14);
  bays({ ax: 'z', c: GZ[0], dir: 1 }, AX1 + 0.5, X1 - 1.5, G0, 14); bays({ ax: 'z', c: GZ[1], dir: -1 }, AX1 + 0.5, X1 - 1.5, G0, 14);
  // warm LED cove at every storey on the atrium walls
  for (const ly of LV) {
    L('ledW', box(0.12, 0.14, AZ1 - AZ0 - 0.6, AX0 + 0.08, ly + 8.2, (AZ0 + AZ1) / 2), box(0.12, 0.14, AZ1 - AZ0 - 0.6, AX1 - 0.08, ly + 8.2, (AZ0 + AZ1) / 2),
      box(AX1 - AX0 - 0.6, 0.14, 0.12, 100, ly + 8.2, AZ0 + 0.08), box(AX1 - AX0 - 0.6, 0.14, 0.12, 100, ly + 8.2, AZ1 - 0.08));
  }
  // vestibule ceilings: LED coves + downlights
  for (const g of [gw, gm, ge]) {
    const top = g === gm ? TOPG : TOPS;
    L('ledW', box(0.14, 0.12, AZ0 - Z0 - 0.5, g.a + 0.4, top - 0.12, (Z0 + AZ0) / 2), box(0.14, 0.12, AZ0 - Z0 - 0.5, g.b - 0.4, top - 0.12, (Z0 + AZ0) / 2));
    for (let z = Z0 + 2; z < AZ0 - 1; z += 3.2) L('fix', cyl(0.22, 0.22, 0.05, (g.a + g.b) / 2, top - 0.06, z, 10));
  }

  /* ------------------------------------------------------------------ skylight roof */
  {
    const w = AX1 - AX0, d = AZ1 - AZ0, cx = (AX0 + AX1) / 2, cz = (AZ0 + AZ1) / 2;
    // raised limestone curb round the opening
    L('lime', box(w + 2, SKY_Y - TOP + 0.1, 1.2, cx, TOP, AZ0 - 0.4, 4), box(w + 2, SKY_Y - TOP + 0.1, 1.2, cx, TOP, AZ1 + 0.4, 4),
      box(1.2, SKY_Y - TOP + 0.1, d, AX0 - 0.4, TOP, cz, 4), box(1.2, SKY_Y - TOP + 0.1, d, AX1 + 0.4, TOP, cz, 4));
    L('ledW', box(w, 0.1, 0.12, cx, TOP + 0.4, AZ0 + 0.35), box(w, 0.1, 0.12, cx, TOP + 0.4, AZ1 - 0.35),
      box(0.12, 0.1, d, AX0 + 0.35, TOP + 0.4, cz), box(0.12, 0.1, d, AX1 - 0.35, TOP + 0.4, cz));
    // steel glazing bars (they cast the grid shadow onto the marble)
    for (let i = 0; i <= 9; i++) L('steel', box(0.3, 0.5, d, AX0 + (i * w) / 9, SKY_Y - 0.1, cz));
    for (let j = 0; j <= 6; j++) L('steel', box(w, 0.5, 0.3, cx, SKY_Y - 0.1, AZ0 + (j * d) / 6));
    // central lantern ribs (visual)
    const gl = new THREE.PlaneGeometry(w, d); gl.rotateX(-Math.PI / 2); gl.translate(cx, SKY_Y + 0.1, cz);
    L('skyGlass', gl);
    // hanging halo chandeliers over the fountain
    for (const [r, y, n] of [[11, 21, 28], [6.6, 23.4, 16]] as [number, number, number][]) {
      const tor = new THREE.TorusGeometry(r, 0.07, 8, 64); tor.rotateX(Math.PI / 2); tor.translate(FX, y, FZ);
      L('gold', tor);
      for (let k = 0; k < n; k++) { const a = (k / n) * Math.PI * 2; L('fix', new THREE.SphereGeometry(0.3, 10, 8).translate(FX + Math.cos(a) * r, y - 0.35, FZ + Math.sin(a) * r)); }
      for (let k = 0; k < 4; k++) { const a = (k / 4) * Math.PI * 2 + 0.4; L('steel', cyl(0.025, 0.025, SKY_Y - y, FX + Math.cos(a) * r, y, FZ + Math.sin(a) * r, 5)); }
    }
  }

  /* ------------------------------------------------------------------ atrium dressing: inlays, palms, lounges, cafe */
  for (const [r0, r1, bin] of [[10.6, 11.2, 'gold'], [17.3, 17.6, 'gold'], [22.5, 23.0, 'gold']] as [number, number, string][]) {
    const rg = new THREE.RingGeometry(r0, r1, 72); rg.rotateX(-Math.PI / 2); rg.translate(FX, FY + 0.006, FZ);
    L(bin, rg);
  }
  // compass inlay lines
  for (const [w, d] of [[44, 0.35], [0.35, 44]]) L('gold', flat(w, d, FX, FY + 0.006, FZ));
  L('poolC', flat(36, 36, FX, FY + 0.03, FZ));
  // palms in planters round the fountain and in the corners
  for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2 + Math.PI / 8; planter(FX + Math.cos(a) * 19.5, FZ + Math.sin(a) * 19.5, 1.5, 1.2); }
  for (const [x, z] of [[62, 88], [138, 88], [62, 135], [138, 135], [84, 83.5], [116, 83.5]]) planter(x, z, 1.3, 1.05);
  // lounge seating groups
  const lounge = (x: number, z: number, yaw: number, sofa: 'sofaA' | 'sofaB') => {
    for (const s of [-1, 1]) {
      put(sofa, [box(2.7, 0.5, 1.0, 0, 0.12, s * 2.3), box(2.7, 0.8, 0.28, 0, 0.5, s * 2.3 + s * 0.46), box(0.3, 0.7, 1.0, -1.2, 0.3, s * 2.3), box(0.3, 0.7, 1.0, 1.2, 0.3, s * 2.3)], x, z, yaw);
      put('cushion', [box(1.0, 0.16, 0.8, -0.5, 0.62, s * 2.3 - s * 0.05), box(1.0, 0.16, 0.8, 0.5, 0.62, s * 2.3 - s * 0.05), box(0.5, 0.45, 0.14, -0.85, 0.7, s * 2.3 + s * 0.3)], x, z, yaw);
    }
    put(sofa, [box(1.0, 0.45, 1.0, -2.7, 0.12, 0), box(0.3, 0.8, 1.0, -3.12, 0.5, 0)], x, z, yaw);
    put('rug', [cyl(2.9, 2.9, 0.02, 0, 0, 0, 32)], x, z, yaw);
    put('tableTop', [cyl(0.7, 0.7, 0.06, 0, 0.42, 0, 24)], x, z, yaw);
    put('gold', [cyl(0.09, 0.09, 0.38, 0, 0.05, 0, 8), cyl(0.4, 0.45, 0.05, 0, 0.0, 0, 16)], x, z, yaw);
    put('fix', [cyl(0.1, 0.1, 0.18, 0, 0.5, 0, 8)], x, z, yaw);
    L('poolW', flat(8, 8, x, FY + 0.03, z));
  };
  lounge(68, 96, 0, 'sofaA'); lounge(132, 96, Math.PI, 'sofaB'); lounge(68, 128, Math.PI / 2, 'sofaB'); lounge(132, 128, -Math.PI / 2, 'sofaA');
  // cafe tables + chairs in front of the coffee lounge
  const cafeTable = (x: number, z: number) => {
    put('tableTop', [cyl(0.55, 0.55, 0.05, 0, 0.74, 0, 20)], x, z, 0);
    put('gold', [cyl(0.05, 0.05, 0.72, 0, 0.02, 0, 8), cyl(0.32, 0.34, 0.04, 0, 0, 0, 14)], x, z, 0);
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + 0.4, cxp = Math.cos(a) * 0.98, czp = Math.sin(a) * 0.98;
      put('chair', [box(0.46, 0.05, 0.46, 0, 0.44, 0), box(0.46, 0.5, 0.05, 0, 0.5, -0.22), box(0.05, 0.44, 0.05, -0.2, 0, 0.2), box(0.05, 0.44, 0.05, 0.2, 0, 0.2), box(0.05, 0.44, 0.05, -0.2, 0, -0.2), box(0.05, 0.44, 0.05, 0.2, 0, -0.2)],
        x + cxp, z + czp, Math.atan2(cxp, czp) + Math.PI);
    }
  };
  for (const x of [80, 90, 100, 110, 120]) cafeTable(x, 141.5);
  for (const x of [85, 95, 105, 115]) cafeTable(x, 134.5);
  L('poolW', flat(46, 16, 100, FY + 0.03, 139));

  /* ------------------------------------------------------------------ build merged meshes */
  const built: THREE.Mesh[] = [];
  for (const k of Object.keys(bins)) {
    const d = DEF[k];
    if (!d) throw new Error(`mall: no material for bin ${k}`);
    const g = mergeGeometries(bins[k], false);
    bins[k].forEach((x) => x.dispose());
    if (!g) continue;
    const m = new THREE.Mesh(g, d[0]);
    m.castShadow = d[1]; m.receiveShadow = d[2]; m.renderOrder = d[3];
    group.add(m);
    built.push(m);
  }

  /* ------------------------------------------------------------------ fountain (animated) */
  const fountain = new THREE.Group();
  fountain.position.set(FX, FY, FZ);
  group.add(fountain);
  const waterMat = std({ color: 0x58c7ee, transparent: true, opacity: 0.8, roughness: 0.04, metalness: 0.15, envMapIntensity: 1, emissive: 0x1a8fb5, emissiveIntensity: 0.15 });
  const jetMat = new THREE.MeshBasicMaterial({ color: 0xd8f4ff, transparent: true, opacity: 0.32, depthWrite: false });
  const stone = M.column, trim = M.gold;
  const fm = (g: THREE.BufferGeometry, mat: THREE.Material, cast = true) => { const m = new THREE.Mesh(g, mat); m.castShadow = cast; m.receiveShadow = true; fountain.add(m); return m; };
  const R = MALL.fountain.r;
  { // basin
    const prof = [new THREE.Vector2(0.01, 0.02), new THREE.Vector2(R - 0.5, 0.02), new THREE.Vector2(R - 0.5, 0.9), new THREE.Vector2(R + 0.4, 0.9), new THREE.Vector2(R + 0.5, 0.0)];
    const lg = new THREE.LatheGeometry(prof, 64);
    fm(lg, new THREE.MeshStandardMaterial({ color: 0xf2ead8, roughness: 0.3, metalness: 0.05, envMap: env, envMapIntensity: 0.6, side: THREE.DoubleSide, emissive: warm, emissiveIntensity: 0 }));
    fm(new THREE.TorusGeometry(R, 0.12, 8, 64).rotateX(Math.PI / 2).translate(0, 0.92, 0), trim, false);
    const w = fm(new THREE.CircleGeometry(R - 0.55, 64).rotateX(-Math.PI / 2).translate(0, 0.72, 0), waterMat, false);
    w.renderOrder = 4;
    // pool lights
    for (let k = 0; k < 14; k++) { const a = (k / 14) * Math.PI * 2; fm(new THREE.CylinderGeometry(0.22, 0.22, 0.04, 10).translate(Math.cos(a) * (R - 1.3), 0.45, Math.sin(a) * (R - 1.3)), M.ledC, false); }
  }
  // tiers
  fm(new THREE.CylinderGeometry(0.9, 1.4, 2.0, 24).translate(0, 1.0, 0), stone);
  fm(new THREE.CylinderGeometry(4.4, 1.0, 1.0, 40, 1, true).translate(0, 2.5, 0), new THREE.MeshStandardMaterial({ color: 0xf2ead8, roughness: 0.3, envMap: env, side: THREE.DoubleSide }));
  fm(new THREE.TorusGeometry(4.4, 0.1, 8, 48).rotateX(Math.PI / 2).translate(0, 3.0, 0), trim, false);
  fm(new THREE.CircleGeometry(4.25, 40).rotateX(-Math.PI / 2).translate(0, 2.85, 0), waterMat, false).renderOrder = 4;
  fm(new THREE.CylinderGeometry(0.45, 0.6, 1.4, 16).translate(0, 3.7, 0), stone);
  fm(new THREE.CylinderGeometry(2.2, 0.6, 0.8, 32, 1, true).translate(0, 4.7, 0), new THREE.MeshStandardMaterial({ color: 0xf2ead8, roughness: 0.3, envMap: env, side: THREE.DoubleSide }));
  fm(new THREE.CircleGeometry(2.1, 32).rotateX(-Math.PI / 2).translate(0, 4.95, 0), waterMat, false).renderOrder = 4;
  fm(new THREE.SphereGeometry(0.38, 16, 12).translate(0, 5.0, 0), trim, false);
  // jets
  const jets: { m: THREE.Mesh; base: number; ph: number; sp: number }[] = [];
  const addJet = (x: number, y: number, z: number, h: number, tilt: number, yaw: number, r: number) => {
    const g = new THREE.CylinderGeometry(r * 0.35, r, 1, 6); g.translate(0, 0.5, 0);
    const m = new THREE.Mesh(g, jetMat);
    m.position.set(x, y, z);
    m.rotation.set(0, yaw, 0);
    m.rotateZ(tilt);
    m.scale.y = h;
    m.renderOrder = 4;
    fountain.add(m);
    jets.push({ m, base: h, ph: rng() * 6.28, sp: 2 + rng() * 1.5 });
  };
  addJet(0, 5.2, 0, 4.2, 0, 0, 0.14);
  for (let k = 0; k < 12; k++) { const a = (k / 12) * Math.PI * 2; addJet(Math.cos(a) * 1.7, 4.95, Math.sin(a) * 1.7, 1.6, 0.6, Math.PI - a, 0.07); }
  for (let k = 0; k < 16; k++) { const a = (k / 16) * Math.PI * 2; addJet(Math.cos(a) * 4.1, 2.9, Math.sin(a) * 4.1, 1.7, 0.7, Math.PI - a, 0.07); }
  for (let k = 0; k < 24; k++) { const a = (k / 24) * Math.PI * 2; addJet(Math.cos(a) * 7.0, 0.74, Math.sin(a) * 7.0, 2.4, -0.55, Math.PI - a, 0.06); }
  // ripples
  const ripples = [0, 1, 2].map((i) => {
    const mat = new THREE.MeshBasicMaterial({ color: 0xe8fbff, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide });
    const m = new THREE.Mesh(new THREE.RingGeometry(0.94, 1, 48).rotateX(-Math.PI / 2).translate(0, 0.76, 0), mat);
    m.renderOrder = 4;
    fountain.add(m);
    return { m, mat, off: i / 3 };
  });

  /* ------------------------------------------------------------------ night / day control */
  const frondMats = [M.frondA, M.frondB];
  const ledList = [M.ledW, M.ledC, M.ledM];
  const dispList = [M.disp0, M.disp1, M.disp2, M.disp3];
  const tmpC = new THREE.Color();
  const update = (e: MallEnv) => {
    const { t, dayF, lamp, neon } = e;
    ledList.forEach((m, i) => (m.emissiveIntensity = (0.7 + neon * 0.9) * (0.92 + 0.08 * Math.sin(t * 2 + i * 2))));
    M.fix.emissiveIntensity = 1.4 + lamp * 3;
    dispList.forEach((m) => (m.emissiveIntensity = 0.5 + lamp * 0.8 - dayF * 0.0));
    M.signs.emissiveIntensity = 0.8 + lamp * 1.1;
    glowSigns.forEach((m) => (m.emissiveIntensity = 0.85 + lamp * 1.0));
    M.glassExt.emissiveIntensity = 0.04 + lamp * 0.6;
    M.glassExt.envMapIntensity = 0.3 + 0.9 * dayF;
    M.marble.emissiveIntensity = 0.015 + lamp * 0.3;
    M.marble.envMapIntensity = 0.3 + 0.45 * dayF;
    M.plaza.emissiveIntensity = lamp * 0.1;
    M.lime.emissiveIntensity = 0.01 + lamp * 0.2;
    M.column.emissiveIntensity = 0.02 + lamp * 0.22;
    frondMats.forEach((m) => (m.emissiveIntensity = lamp * 0.1));
    M.poolW.opacity = 0.14 + lamp * 0.42;
    M.poolC.opacity = 0.14 + lamp * 0.38;
    // skylight picks up the sky's horizon colour: warm at sunset, deep blue at night
    tmpC.copy(e.hor);
    M.skyGlass.emissive.copy(tmpC);
    M.skyGlass.emissiveIntensity = 0.1 + (1 - dayF) * 0.12;
    waterMat.emissiveIntensity = 0.14 + lamp * 0.6;
    for (const j of jets) j.m.scale.y = j.base * (0.86 + 0.14 * Math.sin(t * j.sp + j.ph));
    for (const r of ripples) {
      const k = (t * 0.22 + r.off) % 1;
      r.m.scale.set(1 + k * (R - 1.8), 1, 1 + k * (R - 1.8));
      r.mat.opacity = 0.35 * (1 - k);
    }
  };

  /* ------------------------------------------------------------------ minimap / full-map data */
  const map: MallMapData = {
    name: MALL.name, x0: X0, x1: X1, z0: Z0, z1: Z1,
    atrium: [AX0, AZ0, AX1, AZ1], fountain: { x: FX, z: FZ, r: R }, plazaZ0: MALL.plazaZ0,
    drive: path, driveHW: DHW,
    doors: [
      { x: DOOR_MAIN.x, z: Z0, w: DOOR_MAIN.w, side: 'front' }, { x: DOOR_W.x, z: Z0, w: DOOR_W.w, side: 'front' }, { x: DOOR_E.x, z: Z0, w: DOOR_E.w, side: 'front' },
      { x: X0, z: (GZ[0] + GZ[1]) / 2, w: GZ[1] - GZ[0], side: 'side' }, { x: X1, z: (GZ[0] + GZ[1]) / 2, w: GZ[1] - GZ[0], side: 'side' },
    ],
    units,
  };
  void built;
  return { update, map };
}
