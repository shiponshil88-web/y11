import { applySSS, GRASS_SSS } from './sss';
import { makeMatte } from './matte';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CURB_H, GAS } from './config';
import { sdRoundBox } from './geom';
import { makeCanvas, mulberry32 } from './math';
import { glowTex, type GasMapData } from './shared';
import type { Obstacle } from './city';
import { makePalms, type PalmSpot } from './palms';

/**
 * EDENFALL FUEL - a lit roadside gas station on an avenue lot (block 3,2, facing the central avenue).
 * Three pump islands (six pumps, four pump bays) under an illuminated canopy, a convenience shop, and a pylon price sign:
 * "20 CC - FULL TANK". Park in a bay, stop, press E: 20 CC buys a full tank over a live 10-second refuelling bar.
 */
export interface GasEnv { t: number; dayF: number; lamp: number; neon: number }
export interface Gas {
  update: (e: GasEnv) => void;
  map: GasMapData;
  /** index of the pump bay whose rectangle contains (x, z), else -1 */
  bayAt: (x: number, z: number) => number;
}

type Rect4 = [number, number, number, number];
const FY = CURB_H + 0.04; // forecourt surface height

function tex(c: HTMLCanvasElement) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** green fascia logo: EDENFALL FUEL (+ optional price line) */
function drawFascia(w: number, h: number, price: boolean) {
  const c = makeCanvas(w, h), g = c.getContext('2d')!;
  g.fillStyle = '#05261d'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#10b981'; g.fillRect(0, 0, w, h * 0.09); g.fillRect(0, h * 0.91, w, h * 0.09);
  g.textBaseline = 'middle'; g.textAlign = 'center';
  g.shadowColor = '#34d399'; g.shadowBlur = 10;
  g.fillStyle = '#ecfdf5';
  if (price) {
    g.font = `900 ${h * 0.5}px Orbitron, "Segoe UI", sans-serif`;
    g.textAlign = 'left';
    const a = 'EDENFALL FUEL', b = '20 CC — FULL TANK';
    const wa = g.measureText(a).width;
    g.font = `800 ${h * 0.4}px Orbitron, "Segoe UI", sans-serif`;
    const wb = g.measureText(b).width, gap = h * 0.9, x0 = (w - wa - wb - gap) / 2;
    g.font = `900 ${h * 0.5}px Orbitron, "Segoe UI", sans-serif`;
    g.fillText(a, x0, h * 0.52);
    g.font = `800 ${h * 0.4}px Orbitron, "Segoe UI", sans-serif`;
    g.fillStyle = '#fde68a'; g.shadowColor = '#fbbf24';
    g.fillText(b, x0 + wa + gap, h * 0.52);
  } else {
    g.font = `900 ${h * 0.56}px Orbitron, "Segoe UI", sans-serif`;
    g.fillText('EDENFALL FUEL', w / 2, h * 0.52);
  }
  return c;
}
function drawPylon() {
  const w = 512, h = 832, c = makeCanvas(w, h), g = c.getContext('2d')!;
  g.fillStyle = '#04100d'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#10b981'; g.fillRect(0, 0, w, 250);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = '#ecfdf5';
  g.font = '900 74px Orbitron, "Segoe UI", sans-serif';
  g.fillText('EDENFALL', w / 2, 86); g.fillText('FUEL', w / 2, 170);
  g.fillStyle = '#34d399'; g.fillRect(0, 250, w, 8);
  g.shadowColor = '#fbbf24'; g.shadowBlur = 14;
  g.fillStyle = '#fde68a';
  g.font = '900 150px Orbitron, "Segoe UI", sans-serif';
  g.fillText('20 CC', w / 2, 400);
  g.font = '900 62px Orbitron, "Segoe UI", sans-serif';
  g.fillStyle = '#ffffff'; g.shadowColor = '#34d399';
  g.fillText('FULL TANK', w / 2, 520);
  g.shadowBlur = 0;
  g.fillStyle = '#34d399'; g.fillRect(40, 580, w - 80, 4);
  g.font = '700 40px Orbitron, "Segoe UI", sans-serif'; g.fillStyle = '#a7f3d0';
  g.fillText('10 SECOND REFUEL', w / 2, 650);
  g.font = '700 34px Orbitron, "Segoe UI", sans-serif'; g.fillStyle = '#6ee7b7';
  g.fillText('OPEN 24 / 7', w / 2, 730);
  return c;
}
function drawPumpScreen() {
  const w = 256, h = 160, c = makeCanvas(w, h), g = c.getContext('2d')!;
  g.fillStyle = '#031a14'; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#10b981'; g.lineWidth = 6; g.strokeRect(5, 5, w - 10, h - 10);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = '#6ee7b7'; g.font = '700 26px Orbitron, sans-serif'; g.fillText('FULL TANK', w / 2, 38);
  g.fillStyle = '#fde68a'; g.shadowColor = '#fbbf24'; g.shadowBlur = 10; g.font = '900 64px Orbitron, sans-serif'; g.fillText('20 CC', w / 2, 98);
  g.shadowBlur = 0; g.fillStyle = '#a7f3d0'; g.font = '700 20px Orbitron, sans-serif'; g.fillText('PRESS [E]', w / 2, 140);
  return c;
}

export function buildGasStation(root: THREE.Group, obstacles: Obstacle[], skyEnv: THREE.Texture | null, lots: Rect4[]): Gas {
  const rng = mulberry32(8080);
  const group = new THREE.Group();
  group.name = 'edenfall-fuel';
  root.add(group);
  const { forecourt: F, canopy: C, islands, islandZ, bays, bayZ, bayHW, bayHD, store: S, pylon } = GAS;

  const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ envMap: skyEnv, ...o });
  const M = {
    lawn: std({ color: 0x2f6b3d, roughness: 1, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }),
    slab: std({ color: 0xaeb2b9, roughness: 0.9, envMapIntensity: 0.15 }),
    asphalt: makeMatte(std({ color: 0x2f333c, roughness: 0.92, envMapIntensity: 0.1, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 })),
    white: std({ color: 0xf4f5f7, roughness: 0.5, envMapIntensity: 0.4, emissive: 0xffe9c4, emissiveIntensity: 0 }),
    dark: std({ color: 0x242830, roughness: 0.6, metalness: 0.3, envMapIntensity: 0.3 }),
    island: std({ color: 0xcfd2d8, roughness: 0.85 }),
    glass: std({ color: 0x7fb4c8, roughness: 0.08, metalness: 0.5, envMapIntensity: 1, emissive: 0xffe2a8, emissiveIntensity: 0.1, side: THREE.DoubleSide }),
    green: new THREE.MeshStandardMaterial({ color: 0x063d2c, emissive: 0x10b981, emissiveIntensity: 1 }),
    panel: new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xfff2d6, emissiveIntensity: 1 }),
    yellow: std({ color: 0xf5c518, roughness: 0.6 }),
    bayLine: new THREE.MeshStandardMaterial({ color: 0x0a3d2c, emissive: 0x34d399, emissiveIntensity: 0.6, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -10 }),
  };
  applySSS(M.lawn, GRASS_SSS);
  const glowMat = (c: number) => new THREE.MeshBasicMaterial({
    map: glowTex, color: c, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12,
  });
  const G = { warm: glowMat(0xfff0cf), green: glowMat(0x34d399) };
  const emissiveTex = (c: HTMLCanvasElement) => { const t = tex(c); const m = new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: 0xffffff, emissiveIntensity: 0.9, roughness: 0.5 }); return m; };
  const fasciaMat = emissiveTex(drawFascia(1024, 128, false));
  const storeMat = emissiveTex(drawFascia(1024, 128, true));
  const pylonMat = emissiveTex(drawPylon());
  const screenMat = emissiveTex(drawPumpScreen());
  const signMats = [fasciaMat, storeMat, pylonMat, screenMat];

  const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const add = (m: THREE.Material, g: THREE.BufferGeometry) => { (buckets.get(m) ?? buckets.set(m, []).get(m)!).push(g); };
  const box = (m: THREE.Material, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => {
    const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0);
    g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    add(m, g);
  };
  const obs = (x0: number, x1: number, z0: number, z1: number) => {
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, hx = (x1 - x0) / 2, hz = (z1 - z0) / 2;
    obstacles.push({ minx: x0, maxx: x1, minz: z0, maxz: z1, sd: (x, z) => sdRoundBox(x, z, cx, cz, hx, hz, 0) });
  };
  const plane = (m: THREE.Material, w: number, h: number, x: number, y: number, z: number, ry: number) => {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
    p.position.set(x, y, z); p.rotation.y = ry;
    group.add(p);
  };
  const glowQuad = (m: THREE.Material, x: number, z: number, size: number, y: number) => {
    const g = new THREE.PlaneGeometry(size, size);
    g.rotateX(-Math.PI / 2); g.translate(x, y, z);
    add(m, g);
  };

  /* ---- landscaping on the cleared lots, then the forecourt slab */
  const palms: PalmSpot[] = [];
  for (const [x0, z0, x1, z1] of lots) {
    const g = new THREE.PlaneGeometry(x1 - x0 - 1.6, z1 - z0 - 1.6);
    g.rotateX(-Math.PI / 2); g.translate((x0 + x1) / 2, CURB_H + 0.012, (z0 + z1) / 2);
    add(M.lawn, g);
    const n = Math.floor(((x1 - x0) * (z1 - z0)) / 700);
    for (let k = 0, tries = 0; k < n && tries < 60; tries++) {
      const x = x0 + 4 + rng() * (x1 - x0 - 8), z = z0 + 4 + rng() * (z1 - z0 - 8);
      if (x > F.x0 - 3 && x < F.x1 + 3 && z > F.z0 - 3 && z < F.z1 + 3) continue;
      if (palms.some((p) => Math.hypot(p.x - x, p.z - z) < 11)) continue;
      palms.push({ x, z, y: CURB_H, s: 0.85 + rng() * 0.35, yaw: rng() * 6.28 });
      k++;
    }
  }
  box(M.slab, F.x0, F.x1, CURB_H, FY, F.z0, F.z1);
  box(M.asphalt, C.x0 - 2, C.x1 + 2, FY, FY + 0.012, C.z0 - 1, C.z1 + 4); // darker apron under the canopy
  for (const bx of bays) { // glowing green bay outlines
    const x0 = bx - bayHW + 0.2, x1 = bx + bayHW - 0.2, z0 = bayZ - bayHD + 0.6, z1 = bayZ + bayHD - 0.6, y = FY + 0.012, t = 0.12;
    box(M.bayLine, x0, x1, y, y + 0.012, z0, z0 + t); box(M.bayLine, x0, x1, y, y + 0.012, z1 - t, z1);
    box(M.bayLine, x0, x0 + t, y, y + 0.012, z0, z1); box(M.bayLine, x1 - t, x1, y, y + 0.012, z0, z1);
  }

  /* ---- pump islands + six pumps (a screen on both faces of each pump) */
  const islandRects: Rect4[] = [];
  const iTop = FY + 0.2;
  for (const ix of islands) {
    box(M.island, ix - 0.85, ix + 0.85, FY, iTop, islandZ.z0, islandZ.z1);
    box(M.yellow, ix - 0.88, ix + 0.88, iTop, iTop + 0.03, islandZ.z0, islandZ.z0 + 0.35); box(M.yellow, ix - 0.88, ix + 0.88, iTop, iTop + 0.03, islandZ.z1 - 0.35, islandZ.z1);
    obs(ix - 0.9, ix + 0.9, islandZ.z0, islandZ.z1);
    islandRects.push([ix - 0.85, islandZ.z0, ix + 0.85, islandZ.z1]);
    for (const pz of [(islandZ.z0 + islandZ.z1) / 2 - 2.5, (islandZ.z0 + islandZ.z1) / 2 + 2.5]) {
      box(M.white, ix - 0.3, ix + 0.3, iTop, iTop + 1.5, pz - 0.5, pz + 0.5);
      box(M.green, ix - 0.34, ix + 0.34, iTop + 1.5, iTop + 1.72, pz - 0.54, pz + 0.54);
      box(M.dark, ix - 0.34, ix + 0.34, iTop + 0.55, iTop + 0.62, pz - 0.54, pz + 0.54);
      for (const s of [-1, 1]) {
        box(M.dark, ix + s * 0.3, ix + s * 0.42, iTop + 0.85, iTop + 1.25, pz - 0.12, pz + 0.12); // nozzle holster
        plane(screenMat, 0.62, 0.4, ix + s * 0.312, iTop + 1.1, pz, s > 0 ? Math.PI / 2 : -Math.PI / 2);
      }
      add(M.dark, (() => { const g = new THREE.BoxGeometry(0.6, 0.18, 0.18); g.translate(ix, iTop + 0.45, pz); return g; })());
    }
  }

  /* ---- canopy: slab, fascia band + lit signs, six columns, ceiling light panels */
  const cx = (C.x0 + C.x1) / 2, cz = (C.z0 + C.z1) / 2, cw = C.x1 - C.x0, cd = C.z1 - C.z0;
  box(M.white, C.x0, C.x1, C.y - 0.3, C.y + 0.35, C.z0, C.z1);
  for (const [x0, x1, z0, z1] of [
    [C.x0 - 0.2, C.x1 + 0.2, C.z0 - 0.2, C.z0 + 0.1], [C.x0 - 0.2, C.x1 + 0.2, C.z1 - 0.1, C.z1 + 0.2],
    [C.x0 - 0.2, C.x0 + 0.1, C.z0 - 0.2, C.z1 + 0.2], [C.x1 - 0.1, C.x1 + 0.2, C.z0 - 0.2, C.z1 + 0.2],
  ] as Rect4[]) box(M.white, x0, x1, C.y - 0.45, C.y + 1.05, z0, z1);
  box(M.green, C.x0 - 0.22, C.x1 + 0.22, C.y - 0.55, C.y - 0.45, C.z0 - 0.22, C.z0 + 0.12); box(M.green, C.x0 - 0.22, C.x1 + 0.22, C.y - 0.55, C.y - 0.45, C.z1 - 0.12, C.z1 + 0.22);
  box(M.green, C.x0 - 0.22, C.x0 + 0.12, C.y - 0.55, C.y - 0.45, C.z0 - 0.22, C.z1 + 0.22); box(M.green, C.x1 - 0.12, C.x1 + 0.22, C.y - 0.55, C.y - 0.45, C.z0 - 0.22, C.z1 + 0.22);
  box(M.green, C.x0 - 0.22, C.x1 + 0.22, C.y + 1.05, C.y + 1.14, C.z0 - 0.22, C.z0 + 0.12); box(M.green, C.x0 - 0.22, C.x1 + 0.22, C.y + 1.05, C.y + 1.14, C.z1 - 0.12, C.z1 + 0.22);
  plane(storeMat, 16, 2, cx, C.y + 0.3, C.z0 - 0.23, Math.PI); // north fascia (towards the avenue)
  plane(fasciaMat, 12, 1.5, cx, C.y + 0.3, C.z1 + 0.23, 0);
  plane(fasciaMat, 12, 1.5, C.x0 - 0.23, C.y + 0.3, cz, -Math.PI / 2);
  plane(fasciaMat, 12, 1.5, C.x1 + 0.23, C.y + 0.3, cz, Math.PI / 2);
  for (const ix of islands) for (const zz of [C.z0 + 4.6, C.z1 - 4.6]) {
    box(M.white, ix - 0.3, ix + 0.3, FY, C.y - 0.3, zz - 0.3, zz + 0.3);
    box(M.green, ix - 0.33, ix + 0.33, FY + 0.5, FY + 0.7, zz - 0.33, zz + 0.33);
    obs(ix - 0.35, ix + 0.35, zz - 0.35, zz + 0.35);
  }
  for (const bx of bays) for (const dz of [-6.5, 0, 6.5]) box(M.panel, bx - 1.4, bx + 1.4, C.y - 0.36, C.y - 0.3, bayZ + dz - 0.5, bayZ + dz + 0.5);
  for (const bx of bays) glowQuad(G.warm, bx, bayZ, 15, FY + 0.03);

  /* ---- convenience shop */
  {
    const w = S.x1 - S.x0, cxs = (S.x0 + S.x1) / 2;
    box(M.white, S.x0, S.x1, FY, S.h, S.z0, S.z1);
    box(M.dark, S.x0 - 0.4, S.x1 + 0.4, S.h, S.h + 0.35, S.z0 - 0.9, S.z1 + 0.4);
    box(M.green, S.x0 - 0.4, S.x1 + 0.4, S.h - 0.5, S.h - 0.38, S.z0 - 0.9, S.z0 - 0.88);
    const gt = S.h - 1.9; // glass top
    box(M.glass, S.x0 + 2.5, cxs - 2.2, FY + 0.35, gt, S.z0 - 0.12, S.z0); box(M.glass, cxs + 2.2, S.x1 - 2.5, FY + 0.35, gt, S.z0 - 0.12, S.z0);
    box(M.glass, cxs - 1.6, cxs + 1.6, FY + 0.05, gt, S.z0 - 0.14, S.z0 - 0.02); // sliding doors
    for (let x = S.x0 + 2.5; x <= S.x1 - 2.4; x += 4.2) box(M.dark, x - 0.06, x + 0.06, FY + 0.3, gt, S.z0 - 0.15, S.z0 + 0.02);
    box(M.panel, S.x0 + 2.5, S.x1 - 2.5, S.h - 0.2, S.h - 0.12, S.z0 - 0.8, S.z0 - 0.1); // soft light under the roof edge
    plane(storeMat, 12, 1.5, cxs, S.h - 1.05, S.z0 - 0.03, Math.PI);
    obs(S.x0, S.x1, S.z0, S.z1);
    glowQuad(G.warm, cxs, S.z0 - 5, 22, FY + 0.03);
    void w;
  }

  /* ---- pylon price sign beside the avenue (readable from both directions) */
  box(M.dark, pylon.x - 0.45, pylon.x + 0.45, FY, 4.5, pylon.z - 0.45, pylon.z + 0.45);
  box(M.dark, pylon.x - 0.3, pylon.x + 0.3, 4.4, 10.8, pylon.z - 2.05, pylon.z + 2.05);
  box(M.green, pylon.x - 0.34, pylon.x + 0.34, 10.8, 10.95, pylon.z - 2.1, pylon.z + 2.1);
  plane(pylonMat, 3.8, 6.17, pylon.x - 0.32, 7.6, pylon.z, -Math.PI / 2);
  plane(pylonMat, 3.8, 6.17, pylon.x + 0.32, 7.6, pylon.z, Math.PI / 2);
  obs(pylon.x - 0.5, pylon.x + 0.5, pylon.z - 0.5, pylon.z + 0.5);
  glowQuad(G.green, pylon.x, pylon.z, 14, FY + 0.03);

  for (const [m, geos] of buckets) {
    const g = geos.length === 1 ? geos[0] : mergeGeometries(geos, false)!;
    if (geos.length > 1) geos.forEach((q) => q.dispose());
    const isGlow = m === G.warm || m === G.green;
    const mesh = new THREE.Mesh(g, m);
    mesh.castShadow = !isGlow && m !== M.lawn && m !== M.slab && m !== M.asphalt && m !== M.bayLine;
    mesh.receiveShadow = !isGlow;
    if (isGlow) mesh.renderOrder = 5;
    group.add(mesh);
  }
  makePalms(group, palms);

  const update = (e: GasEnv) => {
    const lit = e.lamp;
    for (const m of signMats) m.emissiveIntensity = 0.55 + e.neon * 0.35;
    M.green.emissiveIntensity = 0.7 + lit * 1.6;
    M.panel.emissiveIntensity = 0.25 + lit * 2.2;
    M.bayLine.emissiveIntensity = 0.4 + lit * 1.4;
    M.glass.emissiveIntensity = 0.08 + lit * 1.0;
    M.white.emissiveIntensity = lit * 0.06;
    G.warm.opacity = lit * 0.6; G.green.opacity = lit * 0.45;
  };

  const bayAt = (x: number, z: number) => {
    if (Math.abs(z - bayZ) > bayHD) return -1;
    for (let i = 0; i < bays.length; i++) if (Math.abs(x - bays[i]) < bayHW) return i;
    return -1;
  };

  const map: GasMapData = {
    name: GAS.name,
    forecourt: [F.x0, F.z0, F.x1, F.z1],
    canopy: [C.x0, C.z0, C.x1, C.z1],
    store: [S.x0, S.z0, S.x1, S.z1],
    islands: islandRects,
    bays: bays.map((x) => ({ x, z: bayZ })),
    pin: { x: (C.x0 + C.x1) / 2, z: (C.z0 + C.z1) / 2 },
  };
  void cd; void cw;
  return { update, map, bayAt };
}
