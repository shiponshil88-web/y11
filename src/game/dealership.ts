import { applySSS, LEAF_SSS } from './sss';
import { makeMatte } from './matte';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CURB_H, DEALER } from './config';
import { sdRoundBox } from './geom';
import { makeCanvas, mulberry32 } from './math';
import { glowTex, type DealerMapData } from './shared';
import type { Obstacle } from './city';
import { buildLuxCar } from './luxCars';
import { contactShadowMat, headMat, tailMat } from './cars';
import { buildHuman, type Human, type HumanLook } from './people';
import { CARS, DEALER_CARS, type CarId } from './garage';

/**
 * APEX MOTORS - the luxury car dealership on block (1,1).
 *
 * A glass-and-concrete showroom facing the central avenue, with a 16 m wide open entrance (door leaves swung open), a canopy with the
 * APEX MOTORS fascia, three lit turntables carrying the SUV / roadster / supercar, a sales desk with a seated owner NPC (laptop, lamp,
 * leather chair), a delivery bay painted on the forecourt, a road-side pylon sign and a rear lot.
 * Collision: only the walls, the door jambs, the canopy columns, the turntables, the desk, the pylon. The doorway and the interior are open ground.
 */
export interface DealerEnv { t: number; dayF: number; lamp: number; neon: number; px: number; pz: number }
export interface DealerZone { kind: 'desk' | 'car'; car?: CarId }
export interface Dealership {
  update: (e: DealerEnv) => void;
  map: DealerMapData;
  /** which interaction zone (owner's desk / a display car) is this point in, if any */
  zoneAt: (x: number, z: number) => DealerZone | null;
}

const FY = CURB_H + 0.012;
const H = 8.5; // interior clear height

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat?: [number, number]) {
  const c = makeCanvas(w, h);
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
  return t;
}

/** the APEX mark: a bold italic wordmark + a stylised peak */
function drawLogo(g: CanvasRenderingContext2D, w: number, h: number, bg: string | null, opts: { sub?: boolean; col?: string } = {}) {
  if (bg) { g.fillStyle = bg; g.fillRect(0, 0, w, h); }
  g.textBaseline = 'middle';
  const sub = opts.sub !== false;
  const fs = h * (sub ? 0.56 : 0.7);
  g.font = `900 italic ${fs}px Orbitron, sans-serif`;
  const gr = g.createLinearGradient(0, 0, w, 0);
  gr.addColorStop(0.2, opts.col || '#ffffff'); gr.addColorStop(1, opts.col || '#ffd0a0');
  g.fillStyle = gr;
  g.textAlign = 'center';
  g.fillText('APEX', w * 0.43, h * (sub ? 0.4 : 0.52));
  // peak mark
  const mx = w * 0.43 + g.measureText('APEX').width / 2 + h * 0.2;
  g.fillStyle = '#ff6a00';
  g.beginPath(); g.moveTo(mx, h * (sub ? 0.62 : 0.78)); g.lineTo(mx + h * 0.22, h * (sub ? 0.16 : 0.2)); g.lineTo(mx + h * 0.44, h * (sub ? 0.62 : 0.78)); g.lineTo(mx + h * 0.3, h * (sub ? 0.62 : 0.78)); g.lineTo(mx + h * 0.22, h * (sub ? 0.4 : 0.5)); g.lineTo(mx + h * 0.14, h * (sub ? 0.62 : 0.78)); g.closePath(); g.fill();
  if (sub) {
    g.font = `700 ${h * 0.2}px Orbitron, sans-serif`;
    g.fillStyle = '#9fe7ff';
    // letter-spaced MOTORS
    const word = 'M O T O R S', tw = g.measureText(word).width;
    g.fillText(word, w * 0.5, h * 0.84);
    g.fillRect(w * 0.5 - tw / 2 - h * 0.35, h * 0.84 - 1, h * 0.25, 2);
    g.fillRect(w * 0.5 + tw / 2 + h * 0.1, h * 0.84 - 1, h * 0.25, 2);
  }
}

export function buildDealership(root: THREE.Group, obstacles: Obstacle[], skyEnv: THREE.Texture | null): Dealership {
  const rng = mulberry32(5151);
  const group = new THREE.Group();
  group.name = 'apex-motors';
  root.add(group);
  const { x0, x1, zF, zB, door } = DEALER;
  const cx = (x0 + x1) / 2, cz = (zF + zB) / 2, W = x1 - x0, D = zF - zB;
  const dxl = door.x - door.w / 2, dxr = door.x + door.w / 2; // door gap edges

  /* ------------------------------------------------------------------ materials */
  const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ envMap: skyEnv, ...o });
  const concreteTex = canvasTex(256, 256, (g) => {
    g.fillStyle = '#9a9ea6'; g.fillRect(0, 0, 256, 256);
    const img = g.getImageData(0, 0, 256, 256);
    for (let i = 0; i < img.data.length; i += 4) { const n = (rng() - 0.5) * 22; img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n; }
    g.putImageData(img, 0, 0);
    g.strokeStyle = 'rgba(40,44,52,.28)'; g.lineWidth = 2; g.strokeRect(1, 1, 254, 254);
    g.fillStyle = 'rgba(40,44,52,.35)';
    for (const [x, y] of [[20, 20], [236, 20], [20, 236], [236, 236]]) { g.beginPath(); g.arc(x, y, 3, 0, 6.3); g.fill(); }
  }, [2, 1]);
  const floorTex = canvasTex(512, 512, (g) => {
    g.fillStyle = '#20232a'; g.fillRect(0, 0, 512, 512);
    const img = g.getImageData(0, 0, 512, 512);
    for (let i = 0; i < img.data.length; i += 4) { const n = (rng() - 0.5) * 8; img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n * 1.2; }
    g.putImageData(img, 0, 0);
    g.strokeStyle = 'rgba(190,200,220,.16)'; g.lineWidth = 3; g.strokeRect(1.5, 1.5, 509, 509);
    g.strokeStyle = 'rgba(190,200,220,.05)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(256, 0); g.lineTo(256, 512); g.moveTo(0, 256); g.lineTo(512, 256); g.stroke();
  }, [W / 6, D / 6]);
  const M = {
    concrete: std({ map: concreteTex, roughness: 0.85, envMapIntensity: 0.2, emissive: 0xffd9a0, emissiveIntensity: 0 }),
    concreteDark: std({ color: 0x3b3f48, roughness: 0.8, envMapIntensity: 0.2 }),
    steel: std({ color: 0x1a1d24, roughness: 0.35, metalness: 0.8, envMapIntensity: 0.8 }),
    chrome: std({ color: 0xdfe5ec, roughness: 0.2, metalness: 0.9, envMapIntensity: 1 }),
    glass: std({ color: 0x8fc4dc, roughness: 0.05, metalness: 0.7, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 1, emissive: 0xbfe8ff, emissiveIntensity: 0.02 }),
    floor: new THREE.MeshPhysicalMaterial({ map: floorTex, roughness: 0.4, metalness: 0.1, clearcoat: 0.35, clearcoatRoughness: 0.25, envMap: skyEnv, envMapIntensity: 0.18, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }),
    lot: makeMatte(std({ color: 0x2a2e37, roughness: 0.95, envMapIntensity: 0.1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 })),
    white: std({ color: 0xf2f4f7, roughness: 0.25, metalness: 0.05, envMapIntensity: 0.6 }),
    stone: std({ color: 0x15171c, roughness: 0.18, metalness: 0.2, envMapIntensity: 0.8 }),
    walnut: std({ color: 0x5a3a24, roughness: 0.55, envMapIntensity: 0.3 }),
    leather: std({ color: 0x15171b, roughness: 0.6, metalness: 0.05, envMapIntensity: 0.4 }),
    plastic: std({ color: 0x23262d, roughness: 0.5, metalness: 0.3 }),
    platform: std({ color: 0x0d0f14, roughness: 0.12, metalness: 0.6, envMapIntensity: 1 }),
    ledW: new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xfff1d6, emissiveIntensity: 1.4 }),
    ledC: new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0x38d8ff, emissiveIntensity: 1.4 }),
    ledO: new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xff7a1a, emissiveIntensity: 1.4 }),
    plant: std({ color: 0x2f7a3f, roughness: 0.8 }),
    pot: std({ color: 0xe8e2d6, roughness: 0.4 }),
    sofa: std({ color: 0x2a3b55, roughness: 0.85 }),
    trunk: std({ color: 0x4a3322, roughness: 1 }),
    leaf: std({ color: 0x24573a, roughness: 0.9 }),
    lampShade: new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xffc46b, emissiveIntensity: 1.6 }),
  };
  applySSS(M.leaf, LEAF_SSS);
  const poolMat = (c: number) => new THREE.MeshBasicMaterial({ map: glowTex, color: c, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12 });
  const poolW = poolMat(0xffd9a0), poolC = poolMat(0x5fd4ff), poolO = poolMat(0xff8a3a);
  const glowMats: THREE.MeshStandardMaterial[] = []; // emissive sign / screen materials (day/night level)
  const signMat = (tex: THREE.Texture, rough = 0.4) => { const m = std({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 1, roughness: rough, envMapIntensity: 0.2 }); glowMats.push(m); return m; };

  /* ------------------------------------------------------------------ helpers */
  const add = (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, o: { cast?: boolean; recv?: boolean; parent?: THREE.Object3D; ro?: number } = {}) => {
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(x, y, z);
    mesh.castShadow = o.cast ?? true;
    mesh.receiveShadow = o.recv ?? true;
    if (o.ro) mesh.renderOrder = o.ro;
    (o.parent ?? group).add(mesh);
    return mesh;
  };
  /** box with its base on y0 */
  const box = (m: THREE.Material, w: number, h: number, d: number, x: number, y0: number, z: number, o?: Parameters<typeof add>[5]) => add(new THREE.BoxGeometry(w, h, d), m, x, y0 + h / 2, z, o);
  const rbox = (m: THREE.Material, w: number, h: number, d: number, r: number, x: number, y0: number, z: number, o?: Parameters<typeof add>[5]) => add(new RoundedBoxGeometry(w, h, d, 2, r), m, x, y0 + h / 2, z, o);
  const cyl = (m: THREE.Material, rt: number, rb: number, h: number, x: number, y0: number, z: number, seg = 20, o?: Parameters<typeof add>[5]) => add(new THREE.CylinderGeometry(rt, rb, h, seg), m, x, y0 + h / 2, z, o);
  const flat = (m: THREE.Material, w: number, d: number, x: number, y: number, z: number, o?: Parameters<typeof add>[5]) => {
    const p = add(new THREE.PlaneGeometry(w, d), m, x, y, z, { cast: false, ...o });
    p.rotation.x = -Math.PI / 2;
    return p;
  };
  const solid = (a0: number, a1: number, b0: number, b1: number) => {
    const ccx = (a0 + a1) / 2, ccz = (b0 + b1) / 2, hx = (a1 - a0) / 2, hz = (b1 - b0) / 2;
    obstacles.push({ minx: a0, maxx: a1, minz: b0, maxz: b1, sd: (x, z) => sdRoundBox(x, z, ccx, ccz, hx, hz, 0) });
  };
  const pillar = (x: number, z: number, r: number) => {
    obstacles.push({ minx: x - r, maxx: x + r, minz: z - r, maxz: z + r, sd: (px, pz) => Math.hypot(px - x, pz - z) - r });
  };

  /* ------------------------------------------------------------------ ground: forecourt, rear lot, delivery bay */
  // showroom floor
  flat(M.floor, W - 0.8, D - 0.8, cx, FY, cz, { recv: true });
  // forecourt: dark paving between the showroom front and the sidewalk edge
  const courtZ0 = zF + 0.4, courtZ1 = -14.5;
  flat(M.lot, W + 30, courtZ1 - courtZ0, cx, FY, (courtZ0 + courtZ1) / 2, { recv: true });
  // light-grey apron band right in front of the glass
  flat(std({ color: 0x6b707a, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 }), W + 8, 9, cx, FY, zF + 5, { recv: true });
  // rear lot with parking lines
  const lotZ0 = zB - 0.4, lotZ1 = -176;
  flat(M.lot, W, lotZ1 - lotZ0, cx, FY, (lotZ0 + lotZ1) / 2, { recv: true });
  {
    const lineM = new THREE.MeshBasicMaterial({ color: 0xdfe5ee, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
    const lines: THREE.BufferGeometry[] = [];
    for (let x = x0 + 6; x <= x1 - 5; x += 4.2) { const g = new THREE.PlaneGeometry(0.12, 5.2); g.rotateX(-Math.PI / 2); g.translate(x, FY + 0.012, -121); lines.push(g); const g2 = g.clone(); g2.translate(0, 0, -29); lines.push(g2); }
    for (const g of lines) add(g, lineM, 0, 0, 0, { cast: false, recv: false });
  }
  // delivery bay (the car you equip appears here, nose towards the avenue)
  const bay = DEALER.bay;
  const bayTex = canvasTex(256, 512, (g) => {
    g.fillStyle = '#12161e'; g.fillRect(0, 0, 256, 512);
    g.strokeStyle = '#ffb020'; g.lineWidth = 10; g.strokeRect(12, 12, 232, 488);
    g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 3; g.setLineDash([22, 16]); g.strokeRect(36, 36, 184, 440); g.setLineDash([]);
    g.fillStyle = '#ffb020'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '900 34px Orbitron, sans-serif'; g.fillText('DELIVERY', 128, 120); g.fillText('BAY', 128, 160);
    g.fillStyle = '#ffffff'; g.font = '700 16px Orbitron, sans-serif'; g.fillText('YOUR CAR ARRIVES HERE', 128, 204);
    g.fillStyle = '#ffb020';
    g.beginPath(); g.moveTo(128, 470); g.lineTo(68, 380); g.lineTo(106, 380); g.lineTo(106, 290); g.lineTo(150, 290); g.lineTo(150, 380); g.lineTo(188, 380); g.closePath(); g.fill();
  });
  const bayMat = new THREE.MeshStandardMaterial({ map: bayTex, emissiveMap: bayTex, emissive: 0xffffff, emissiveIntensity: 0.3, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -10 });
  const bayMesh = flat(bayMat, 7.4, 11.6, bay.x, FY + 0.015, bay.z, { recv: true });
  bayMesh.renderOrder = 2;
  for (const s of [-1, 1]) for (const z of [-5.4, 5.4]) box(M.ledO, 0.3, 0.1, 0.3, bay.x + s * 3.5, FY, bay.z + z, { cast: false });
  flat(poolO, 16, 20, bay.x, FY + 0.03, bay.z, { cast: false }).renderOrder = 5;

  /* ------------------------------------------------------------------ structure */
  const WT = 0.8; // wall thickness
  const plinthH = 0.9, headerH = 1.5;
  // side + back walls: concrete plinth, glass band, concrete upper band
  /** a side wall running along z at x = c: concrete plinth, glass band with steel mullions, concrete upper band */
  const wallRun = (c: number, a0: number, a1: number) => {
    const len = a1 - a0, mid = (a0 + a1) / 2, bandH = H - plinthH - headerH;
    box(M.concrete, WT, plinthH, len, c, 0, mid);
    box(M.glass, 0.12, bandH, len, c, plinthH, mid, { cast: false });
    const n = Math.max(2, Math.round(len / 4.5));
    for (let i = 0; i <= n; i++) box(M.steel, 0.26, bandH, 0.18, c, plinthH, a0 + (len * i) / n);
    box(M.concrete, WT, headerH, len, c, H - headerH, mid);
  };
  wallRun(x0, zB, zF); // west wall
  wallRun(x1, zB, zF); // east wall
  // back wall is solid concrete
  box(M.concrete, W + WT, H, WT, cx, 0, zB);
  // front: glass curtain wall in two long runs either side of the entrance, concrete piers, header beam over the doorway
  const frontRun = (a0: number, a1: number) => {
    const len = a1 - a0, n = Math.max(2, Math.round(len / 9.5));
    box(M.concrete, len, plinthH, WT, (a0 + a1) / 2, 0, zF);
    box(M.glass, len, H - plinthH - headerH, 0.12, (a0 + a1) / 2, plinthH, zF, { cast: false });
    box(M.concrete, len, headerH, WT, (a0 + a1) / 2, H - headerH, zF);
    for (let i = 0; i <= n; i++) {
      const a = a0 + (len * i) / n;
      box(M.concrete, 0.9, H, 1.0, a, 0, zF); // concrete pier
      if (i < n) for (let k = 1; k < 3; k++) box(M.steel, 0.14, H - plinthH - headerH, 0.22, a + ((len / n) * k) / 3, plinthH, zF); // glazing bars
    }
  };
  frontRun(x0, dxl);
  frontRun(dxr, x1);
  box(M.concrete, door.w + 1.8, 2.4, 1.0, door.x, H - 2.4, zF); // header beam over the entrance
  box(M.steel, door.w, 0.25, 0.4, door.x, H - 2.55, zF + 0.05); // steel soffit rail
  // open entrance door leaves (frames + glass), swung out through ~100 degrees against the facade
  for (const s of [-1, 1]) {
    const jx = door.x + s * (door.w / 2 - 0.15);
    const leaf = new THREE.Group();
    leaf.position.set(jx, 0, zF + 0.4);
    leaf.rotation.y = s * 0.12; // nearly perpendicular to the wall, slightly splayed
    group.add(leaf);
    const LW = 2.7, LH = 3.6;
    box(M.glass, 0.06, LH, LW, 0, 0.15, LW / 2, { parent: leaf, cast: false });
    box(M.chrome, 0.12, LH + 0.1, 0.1, 0, 0.1, 0.05, { parent: leaf });
    box(M.chrome, 0.12, LH + 0.1, 0.1, 0, 0.1, LW, { parent: leaf });
    box(M.chrome, 0.12, 0.1, LW, 0, LH + 0.1, LW / 2, { parent: leaf });
    box(M.chrome, 0.12, 0.1, LW, 0, 0.1, LW / 2, { parent: leaf });
    box(M.chrome, 0.1, 1.0, 0.06, s * 0.1, 1.2, LW - 0.35, { parent: leaf }); // pull handle
  }
  // door leaves are thin solid blades; the rest of the doorway stays open
  for (const s of [-1, 1]) {
    const jx = door.x + s * (door.w / 2 - 0.15);
    solid(jx - 0.25, jx + 0.25, zF + 0.3, zF + 3.1);
  }
  // roof slab + parapet
  box(M.concreteDark, W + 1.6, 0.7, D + 1.6, cx, H, cz);
  box(M.concrete, W + 1.8, 0.5, 0.5, cx, H + 0.7, zF + 0.8);
  // front canopy
  const CAN = 7;
  box(M.concreteDark, W + 1.6, 0.5, CAN, cx, H, zF + CAN / 2 + 0.4);
  const fasciaY = H - 0.4, fasciaH = 2.6;
  box(M.concrete, W + 1.6, fasciaH, 0.5, cx, fasciaY, zF + CAN + 0.15);
  // illuminated fascia sign
  const fasciaTex = canvasTex(2048, 168, (g) => {
    g.fillStyle = '#0b0e14'; g.fillRect(0, 0, 2048, 168);
    g.strokeStyle = '#ff6a00'; g.lineWidth = 6; g.strokeRect(10, 10, 2028, 148);
    g.font = '900 italic 118px Orbitron, sans-serif'; g.textBaseline = 'middle'; g.textAlign = 'center';
    const gr = g.createLinearGradient(500, 0, 1500, 0); gr.addColorStop(0, '#ffffff'); gr.addColorStop(1, '#ffd0a0');
    g.fillStyle = gr; g.fillText('APEX', 760, 88);
    g.fillStyle = '#7fe7ff'; g.font = '700 86px Orbitron, sans-serif'; g.fillText('M O T O R S', 1320, 92);
    g.fillStyle = '#ff6a00';
    for (const x0p of [150, 1850]) { g.beginPath(); g.moveTo(x0p - 60, 130); g.lineTo(x0p, 40); g.lineTo(x0p + 60, 130); g.lineTo(x0p + 28, 130); g.lineTo(x0p, 86); g.lineTo(x0p - 28, 130); g.closePath(); g.fill(); }
  });
  const fasciaM = signMat(fasciaTex);
  const fs = new THREE.Mesh(new THREE.PlaneGeometry(W - 6, ((W - 6) / 2048) * 168), fasciaM);
  fs.position.set(cx, fasciaY + fasciaH / 2, zF + CAN + 0.42);
  group.add(fs);
  // canopy columns (slim steel) + LED underside strips
  const canCols = [x0 + 1.5, dxl - 3, dxr + 3, x1 - 1.5];
  for (const x of canCols) { cyl(M.steel, 0.28, 0.3, H, x, 0, zF + CAN - 0.8, 16); pillar(x, zF + CAN - 0.8, 0.34); }
  for (const dz of [1.5, 3.4, 5.3]) box(M.ledW, W - 4, 0.08, 0.12, cx, H - 0.06, zF + dz + 0.4, { cast: false });
  flat(poolW, W, CAN + 3, cx, FY + 0.03, zF + CAN / 2 + 1, { cast: false }).renderOrder = 5;
  // roof-top sign: big backlit APEX letters on a frame
  {
    const rt = canvasTex(1024, 256, (g) => drawLogo(g, 1024, 256, '#0b0e14'));
    const m = signMat(rt);
    const sw = 22, sh = 5.5;
    box(M.steel, sw + 0.6, sh + 0.6, 0.4, cx, H + 1.6, zF + 0.9);
    const p = new THREE.Mesh(new THREE.PlaneGeometry(sw, sh), m);
    p.position.set(cx, H + 1.6 + (sh + 0.6) / 2, zF + 1.12);
    group.add(p);
    for (const s of [-1, 1]) box(M.steel, 0.4, 1.8, 0.4, cx + s * (sw / 2 - 1.5), H + 0.7, zF + 0.9);
  }
  // solid collision: walls, piers (front runs), back
  solid(x0 - WT / 2, x0 + WT / 2, zB - WT / 2, zF + WT / 2);
  solid(x1 - WT / 2, x1 + WT / 2, zB - WT / 2, zF + WT / 2);
  solid(x0 - WT / 2, x1 + WT / 2, zB - WT / 2, zB + WT / 2);
  solid(x0 - WT / 2, dxl, zF - WT / 2, zF + WT / 2);
  solid(dxr, x1 + WT / 2, zF - WT / 2, zF + WT / 2);

  /* ------------------------------------------------------------------ interior: ceiling lights, logo wall, plants, lounge */
  for (let z = zB + 6; z < zF - 3; z += 8) for (const x of [cx - 30, cx, cx + 30]) {
    box(M.ledW, 14, 0.1, 0.5, x, H - 0.12, z, { cast: false });
  }
  for (const s of [-1, 1]) box(M.ledC, 0.14, 0.14, D - 3, s * (W / 2 - 0.9) + cx, 3.5, cz, { cast: false }); // cyan cove along the side walls
  // back wall: giant backlit logo + cove
  {
    const bt = canvasTex(2048, 512, (g) => {
      g.fillStyle = '#080a10'; g.fillRect(0, 0, 2048, 512);
      const rg = g.createRadialGradient(1024, 256, 40, 1024, 256, 900); rg.addColorStop(0, 'rgba(255,106,0,.35)'); rg.addColorStop(1, 'rgba(255,106,0,0)');
      g.fillStyle = rg; g.fillRect(0, 0, 2048, 512);
      drawLogo(g, 2048, 512, null);
      g.fillStyle = 'rgba(255,255,255,.65)'; g.font = '700 30px Orbitron, sans-serif'; g.textAlign = 'center';
      g.fillText('LUXURY · PERFORMANCE · 200 – 400 CC', 1024, 470);
    });
    const m = signMat(bt, 0.6);
    const p = new THREE.Mesh(new THREE.PlaneGeometry(36, 9), m);
    p.position.set(cx, 4.9, zB + WT / 2 + 0.04);
    group.add(p);
    box(M.ledO, 36.4, 0.12, 0.12, cx, 9.45 - 0.2, zB + WT / 2 + 0.1, { cast: false });
    box(M.ledO, 36.4, 0.12, 0.12, cx, 0.4, zB + WT / 2 + 0.1, { cast: false });
  }
  const plant = (x: number, z: number, s = 1) => {
    cyl(M.pot, 0.55 * s, 0.42 * s, 0.9 * s, x, FY, z, 16);
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * Math.PI * 2;
      const leaf = add(new THREE.ConeGeometry(0.18 * s, 1.5 * s, 6), M.plant, x + Math.cos(a) * 0.28 * s, FY + (0.9 + 0.7) * s, z + Math.sin(a) * 0.28 * s, { cast: false });
      leaf.rotation.set(Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5);
    }
  };
  for (const [x, z] of [[x0 + 2.5, zB + 2.5], [x1 - 2.5, zB + 2.5], [x0 + 2.5, zF - 2.5], [x1 - 2.5, zF - 2.5], [dxl - 2, zF - 2], [dxr + 2, zF - 2]]) plant(x, z, 1.15);
  // waiting lounge by the west wall
  {
    const lx = x0 + 6.5, lz = -78;
    rbox(M.sofa, 3.2, 0.5, 1.0, 0.1, lx, FY, lz, {}); rbox(M.sofa, 3.2, 0.75, 0.3, 0.1, lx, FY + 0.45, lz - 0.45, {});
    rbox(M.sofa, 1.0, 0.5, 2.4, 0.1, lx - 2.2, FY, lz + 1.3, {}); rbox(M.sofa, 0.3, 0.75, 2.4, 0.1, lx - 2.65, FY + 0.45, lz + 1.3, {});
    cyl(M.stone, 0.8, 0.8, 0.06, lx + 0.2, FY + 0.4, lz + 1.6, 28); cyl(M.chrome, 0.06, 0.06, 0.4, lx + 0.2, FY, lz + 1.6, 8);
    flat(std({ color: 0x38465f, roughness: 1, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }), 5.5, 5.5, lx - 0.6, FY + 0.012, lz + 1.0);
    solid(lx - 3.2, lx + 1.8, lz - 1.2, lz + 3.2);
  }

  /* ------------------------------------------------------------------ the three turntables + luxury cars + price boards */
  const pads = DEALER.pads, R = DEALER.padR;
  const turn: { car: THREE.Group; ring: THREE.Mesh; id: CarId; phase: number }[] = [];
  const ringMats: THREE.MeshStandardMaterial[] = [];
  DEALER_CARS.forEach((id, i) => {
    const p = pads[i], spec = CARS[id];
    // platform: stepped dark disc with a glowing edge ring and an under-light pool
    cyl(M.platform, R, R + 0.15, 0.3, p.x, FY, p.z, 56);
    cyl(M.platform, R - 0.45, R - 0.45, 0.06, p.x, FY + 0.3, p.z, 56);
    const rm = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: id === 'supercar' ? 0xff7a1a : id === 'roadster' ? 0x2f8bff : 0xffd37a, emissiveIntensity: 1.6 });
    ringMats.push(rm);
    const ring = add(new THREE.TorusGeometry(R - 0.2, 0.07, 8, 72), rm, p.x, FY + 0.34, p.z, { cast: false });
    ring.rotation.x = Math.PI / 2;
    const pool = flat(id === 'supercar' ? poolO : id === 'roadster' ? poolC : poolW, R * 3.6, R * 3.6, p.x, FY + 0.03, p.z, { cast: false });
    pool.renderOrder = 5;
    const lux = buildLuxCar(id as 'suv' | 'roadster' | 'supercar', { head: headMat, tail: tailMat, shadow: contactShadowMat });
    lux.group.position.set(p.x, FY + 0.36, p.z);
    group.add(lux.group);
    turn.push({ car: lux.group, ring, id, phase: i * 1.9 });
    pillar(p.x, p.z, R);
    // price board facing the entrance
    const bt = canvasTex(512, 320, (g) => {
      g.fillStyle = '#0b0e14'; g.fillRect(0, 0, 512, 320);
      g.strokeStyle = id === 'supercar' ? '#ff7a1a' : id === 'roadster' ? '#4aa3ff' : '#ffd37a'; g.lineWidth = 6; g.strokeRect(8, 8, 496, 304);
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillStyle = '#9fe7ff'; g.font = '700 22px Orbitron, sans-serif'; g.fillText('APEX MOTORS', 256, 36);
      g.fillStyle = '#ffffff'; g.font = '900 31px Orbitron, sans-serif';
      const words = spec.name.toUpperCase().split(' ');
      const half = Math.ceil(words.length / 2);
      g.fillText(words.slice(0, half).join(' '), 256, 92); g.fillText(words.slice(half).join(' '), 256, 130);
      g.fillStyle = '#ff7ac8'; g.font = '900 78px Orbitron, sans-serif'; g.fillText(`${spec.price} CC`, 256, 214);
      g.fillStyle = 'rgba(220,235,255,.75)'; g.font = '700 18px Orbitron, sans-serif'; g.fillText(`${Math.round(spec.maxSpeed * 3.6)} KM/H · ${spec.sheet.engine}`, 256, 272);
      g.fillStyle = 'rgba(255,255,255,.5)'; g.font = '700 14px Orbitron, sans-serif'; g.fillText('PRESS  E  TO BROWSE & BUY', 256, 298);
    });
    const bm = signMat(bt, 0.5);
    const bz = p.z + R + 1.9;
    box(M.steel, 0.12, 0.8, 0.12, p.x, FY, bz);
    const bp = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.06), bm);
    bp.position.set(p.x, FY + 1.25, bz + 0.12);
    bp.rotation.x = -0.28;
    group.add(bp);
    box(M.steel, 1.8, 1.16, 0.08, p.x, FY + 0.72, bz + 0.05).rotation.x = -0.28;
  });

  /* ------------------------------------------------------------------ sales desk + owner NPC + laptop + lamp */
  const dk = DEALER.desk;
  const deskG = new THREE.Group();
  deskG.position.set(dk.x, FY, dk.z);
  group.add(deskG);
  const dBox = (m: THREE.Material, w: number, h: number, d: number, x: number, y0: number, z: number, o: Parameters<typeof add>[5] = {}) => box(m, w, h, d, x, y0, z, { parent: deskG, ...o });
  // body: a white lacquer counter with a walnut inlay, dark stone top, LED toe-kick
  dBox(M.white, 6.4, 0.76, 0.16, 0, 0, 0.85); // front modesty panel
  dBox(M.walnut, 5.6, 0.5, 0.05, 0, 0.14, 0.945); // wood inlay
  dBox(M.white, 0.2, 0.76, 1.9, -3.1, 0, 0); dBox(M.white, 0.2, 0.76, 1.9, 3.1, 0, 0); // end panels
  dBox(M.stone, 6.7, 0.06, 2.0, 0, 0.76, 0); // stone top
  dBox(M.ledC, 6.2, 0.04, 0.05, 0, 0.04, 0.98, { cast: false }); // LED toe-kick
  dBox(M.steel, 6.3, 0.03, 0.03, 0, 0.82, 1.0); // chrome edge
  // drawers pedestal inside (behind the panel)
  dBox(M.plastic, 1.2, 0.7, 1.4, 2.35, 0.02, -0.1);
  // owner's name plate + brand plaque on the front
  {
    const t = canvasTex(512, 160, (g) => {
      g.fillStyle = '#0b0e14'; g.fillRect(0, 0, 512, 160);
      g.strokeStyle = '#ff6a00'; g.lineWidth = 5; g.strokeRect(6, 6, 500, 148);
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillStyle = '#ffffff'; g.font = '900 44px Orbitron, sans-serif'; g.fillText('MR. APEX', 256, 58);
      g.fillStyle = '#9fe7ff'; g.font = '700 24px Orbitron, sans-serif'; g.fillText('DEALERSHIP OWNER', 256, 112);
    });
    const p = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.195), signMat(t, 0.5));
    p.position.set(-1.9, 0.38, 1.0);
    deskG.add(p);
    const lt = canvasTex(1024, 192, (g) => drawLogo(g, 1024, 192, '#f2f4f7', { sub: false, col: '#14161c' }));
    const lp = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 0.36), new THREE.MeshStandardMaterial({ map: lt, roughness: 0.4 }));
    lp.position.set(0.5, 0.42, 0.935);
    deskG.add(lp);
    // "[E]" floating prompt marker above the desk
  }
  // laptop (screen faces the owner, back glows with the logo)
  {
    const lap = new THREE.Group();
    lap.position.set(0.35, 0.82, -0.5);
    deskG.add(lap);
    box(M.chrome, 0.36, 0.016, 0.25, 0, 0.0, 0, { parent: lap });
    box(M.plastic, 0.3, 0.004, 0.14, 0, 0.016, -0.02, { parent: lap, cast: false });
    const hinge = new THREE.Group();
    hinge.position.set(0, 0.01, 0.125);
    hinge.rotation.x = 0.24; // screen leans back (towards the customers); its face looks at the owner (-z)
    lap.add(hinge);
    box(M.chrome, 0.36, 0.23, 0.012, 0, 0, 0, { parent: hinge });
    const st = canvasTex(512, 320, (g) => {
      g.fillStyle = '#071018'; g.fillRect(0, 0, 512, 320);
      const gr = g.createLinearGradient(0, 0, 512, 0); gr.addColorStop(0, '#0f2b44'); gr.addColorStop(1, '#3a1a08'); g.fillStyle = gr; g.fillRect(0, 0, 512, 40);
      g.fillStyle = '#9fe7ff'; g.font = '700 22px Orbitron, sans-serif'; g.textBaseline = 'middle'; g.fillText('APEX MOTORS · SALES', 16, 22);
      const rows = [['SUV', '250 CC'], ['ROADSTER', '320 CC'], ['V10 SUPERCAR', '400 CC']];
      rows.forEach(([n, p], i) => {
        g.fillStyle = i % 2 ? '#0c1722' : '#101f2e'; g.fillRect(16, 70 + i * 62, 480, 52);
        g.fillStyle = '#e6f1ff'; g.font = '700 22px Orbitron, sans-serif'; g.textAlign = 'left'; g.fillText(n, 30, 96 + i * 62);
        g.fillStyle = '#ff7ac8'; g.textAlign = 'right'; g.fillText(p, 480, 96 + i * 62);
      });
      g.fillStyle = '#38d98a'; g.textAlign = 'left'; g.font = '700 16px Orbitron, sans-serif'; g.fillText('● CUSTOMER WAITING', 16, 300);
    });
    const sm = new THREE.MeshBasicMaterial({ map: st, toneMapped: false });
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.33, 0.2), sm);
    scr.position.set(0, 0, -0.0072);
    scr.rotation.y = Math.PI;
    hinge.add(scr);
    const logo = new THREE.Mesh(new THREE.CircleGeometry(0.03, 20), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    logo.position.set(0, 0, 0.0072);
    hinge.add(logo);
  }
  // desk lamp (emissive shade + warm light pool on the stone)
  {
    const lamp = new THREE.Group();
    lamp.position.set(2.7, 0.82, -0.5);
    deskG.add(lamp);
    cyl(M.steel, 0.12, 0.14, 0.03, 0, 0, 0, 20, { parent: lamp });
    const a1 = box(M.steel, 0.025, 0.5, 0.025, 0, 0.02, 0, { parent: lamp }); a1.rotation.z = 0.28; a1.position.set(-0.07, 0.27, 0);
    const a2 = box(M.steel, 0.025, 0.46, 0.025, 0, 0, 0, { parent: lamp }); a2.rotation.z = -1.0; a2.position.set(-0.07 - 0.18, 0.55, 0);
    const shade = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.14, 20, 1, true), M.lampShade);
    (shade.material as THREE.Material).side = THREE.DoubleSide;
    shade.position.set(-0.36, 0.64, 0);
    shade.rotation.z = 0.35;
    lamp.add(shade);
    const pool = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.4), poolW);
    pool.rotation.x = -Math.PI / 2; pool.position.set(-0.45, 0.012, 0.1); pool.renderOrder = 6;
    lamp.add(pool);
  }
  // little extras: pen holder, phone, tablet stand
  cyl(M.chrome, 0.04, 0.04, 0.11, -2.5, 0.82, -0.4, 12, { parent: deskG }); // pen holder
  box(M.plastic, 0.2, 0.012, 0.1, -1.2, 0.82, -0.35, { parent: deskG }); // phone
  // the owner's chair (executive swivel) on the north side
  const chairZ = -1.2;
  const chair = new THREE.Group();
  chair.position.set(0.35, 0, chairZ);
  deskG.add(chair);
  cyl(M.chrome, 0.05, 0.05, 0.3, 0, 0.05, 0, 10, { parent: chair });
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    const leg = box(M.chrome, 0.06, 0.04, 0.34, 0, 0.06, 0, { parent: chair });
    leg.position.set(Math.sin(a) * 0.17, 0.07, Math.cos(a) * 0.17); leg.rotation.y = a;
    cyl(M.plastic, 0.03, 0.03, 0.05, Math.sin(a) * 0.33, 0, Math.cos(a) * 0.33, 8, { parent: chair });
  }
  rbox(M.leather, 0.56, 0.1, 0.54, 0.04, 0, 0.36, 0, { parent: chair }); // seat (top at 0.46 above the floor-level group origin)
  rbox(M.leather, 0.5, 0.78, 0.1, 0.04, 0, 0.5, -0.3, { parent: chair }).rotation.x = -0.1; // backrest
  rbox(M.leather, 0.3, 0.22, 0.09, 0.04, 0, 1.22, -0.34, { parent: chair }); // headrest
  for (const s of [-1, 1]) { box(M.chrome, 0.04, 0.2, 0.04, 0, 0.46, 0, { parent: chair }).position.set(s * 0.3, 0.55, 0.02); rbox(M.plastic, 0.07, 0.04, 0.34, 0.015, s * 0.3, 0.66, 0.02, { parent: chair }); }
  // --- the owner himself: a sharp navy suit, seated, hands on the laptop
  const OWNER_LOOK: HumanLook = {
    skin: '#d9a47e', hair: '#1a1410', top: '#101a30', topAccent: '#ff6a00', pants: '#0d1424', shoes: '#0a0a0c',
    hairStyle: 'short', backpack: false, jacket: true, height: 1.04, width: 1.0,
  };
  const owner: Human = buildHuman(OWNER_LOOK);
  owner.root.position.set(dk.x + 0.35, FY - 0.46 * 1.04 + 0.04, dk.z + chairZ + 0.02);
  owner.root.rotation.y = Math.PI; // faces the customers (+z)
  group.add(owner.root);
  owner.hipL.rotation.set(1.5, 0, -0.07); owner.hipR.rotation.set(1.5, 0, 0.07);
  owner.kneeL.rotation.x = -1.5; owner.kneeR.rotation.x = -1.5;
  owner.torso.rotation.x = -0.06;
  owner.shoulderL.rotation.set(0.95, 0, -0.1); owner.shoulderR.rotation.set(0.95, 0, 0.1);
  owner.elbowL.rotation.x = 0.62; owner.elbowR.rotation.x = 0.62;
  owner.head.rotation.x = -0.22;
  // golden "E" marker bobbing over his head so the desk is easy to find
  const markerMat = new THREE.MeshStandardMaterial({ color: 0xffb020, emissive: 0xffb020, emissiveIntensity: 1.6, roughness: 0.3 });
  const marker = new THREE.Mesh(new THREE.OctahedronGeometry(0.2), markerMat);
  marker.scale.set(0.75, 1.1, 0.75);
  marker.position.set(dk.x + 0.35, FY + 2.65, dk.z + chairZ);
  group.add(marker);
  solid(dk.x - 3.5, dk.x + 3.5, dk.z - 2.1, dk.z + 1.1); // desk + the chair space behind it

  /* ------------------------------------------------------------------ road-side pylon, trees, flags */
  {
    const px = x1 + 0, pz = -26;
    const pt = canvasTex(256, 1024, (g) => {
      g.fillStyle = '#0b0e14'; g.fillRect(0, 0, 256, 1024);
      g.strokeStyle = '#ff6a00'; g.lineWidth = 8; g.strokeRect(6, 6, 244, 1012);
      g.save(); g.translate(128, 512); g.rotate(-Math.PI / 2);
      drawLogo(g, 900, 200, null); g.restore();
      g.fillStyle = '#ff6a00'; g.beginPath(); g.moveTo(128, 70); g.lineTo(200, 210); g.lineTo(56, 210); g.closePath(); g.fill();
      g.fillStyle = '#fff'; g.font = '700 30px Orbitron, sans-serif'; g.textAlign = 'center'; g.fillText('200–400 CC', 128, 960);
    });
    const pm = signMat(pt, 0.5);
    box(M.steel, 3.4, 15, 0.5, px, 0, pz);
    for (const s of [-1, 1]) { const p = new THREE.Mesh(new THREE.PlaneGeometry(3.0, 14.2), pm); p.position.set(px, 7.6, pz + s * 0.27); if (s < 0) p.rotation.y = Math.PI; group.add(p); }
    box(M.ledO, 3.5, 0.15, 0.6, px, 15, pz, { cast: false });
    solid(px - 1.8, px + 1.8, pz - 0.4, pz + 0.4);
    flat(poolO, 12, 12, px, FY + 0.03, pz, { cast: false }).renderOrder = 5;
  }
  // trees behind and beside the rear lot
  {
    const trunkG: THREE.BufferGeometry[] = [], leafG: THREE.BufferGeometry[] = [];
    const tree = (x: number, z: number, s: number) => {
      const t = new THREE.CylinderGeometry(0.22 * s, 0.32 * s, 2.6 * s, 6); t.translate(x, FY + 1.3 * s, z); trunkG.push(t);
      const c1 = new THREE.ConeGeometry(2.1 * s, 5 * s, 8); c1.translate(x, FY + 5 * s, z);
      const c2 = new THREE.ConeGeometry(1.5 * s, 4 * s, 8); c2.translate(x, FY + 8 * s, z);
      leafG.push(c1, c2);
    };
    for (let x = x0 + 4; x <= x1 - 3; x += 9) tree(x + (rng() - 0.5) * 3, -171 + (rng() - 0.5) * 2, 0.9 + rng() * 0.5);
    for (let z = -112; z > -170; z -= 11) { tree(x0 - 2.5 + (rng() - 0.5), z, 0.9 + rng() * 0.4); tree(x1 + 2.5 + (rng() - 0.5), z, 0.9 + rng() * 0.4); }
    for (const [x, z] of [[x0 - 6, -22], [x0 - 6, -48], [x1 + 6, -44], [x1 + 10, -60]]) tree(x, z, 0.8 + rng() * 0.3);
    const merge = (gs: THREE.BufferGeometry[], m: THREE.Material) => {
      const g = mergeGeometries(gs, false);
      gs.forEach((x) => x.dispose());
      if (g) add(g, m, 0, 0, 0, { cast: true });
    };
    merge(trunkG, M.trunk);
    merge(leafG, M.leaf);
  }

  /* ------------------------------------------------------------------ interior lights (real lights: they warm the cars at night) */
  const lights = [-26, 26].map((dx) => {
    const l = new THREE.PointLight(0xffe2b8, 60, 48, 2);
    l.position.set(cx + dx, H - 1.2, cz);
    group.add(l);
    return l;
  });
  const lights2 = [new THREE.PointLight(0xffe2b8, 40, 30, 2)];
  lights2[0].position.set(dk.x, H - 1.5, dk.z - 3);
  group.add(lights2[0]);

  /* ------------------------------------------------------------------ per-frame */
  const oz = owner.root.position.z, ox = owner.root.position.x;
  const update = (e: DealerEnv) => {
    const { t, lamp, dayF, neon } = e;
    // turntables
    for (const tt of turn) {
      tt.car.rotation.y = t * 0.32 + tt.phase;
      (tt.ring.material as THREE.MeshStandardMaterial).emissiveIntensity = 1.2 + lamp * 1.6 + 0.25 * Math.sin(t * 2 + tt.phase);
    }
    // night / day glow
    const led = 0.9 + lamp * 1.4;
    M.ledW.emissiveIntensity = led; M.ledC.emissiveIntensity = led * (0.9 + 0.1 * Math.sin(t * 2)); M.ledO.emissiveIntensity = led;
    glowMats.forEach((m) => (m.emissiveIntensity = 0.75 + lamp * 1.1 + neon * 0.05));
    M.glass.emissiveIntensity = 0.02 + lamp * 0.35;
    M.glass.envMapIntensity = 0.3 + 0.9 * dayF;
    M.concrete.emissiveIntensity = lamp * 0.12;
    M.floor.envMapIntensity = 0.1 + 0.15 * dayF;
    M.lampShade.emissiveIntensity = 1.0 + lamp * 1.6;
    markerMat.emissiveIntensity = 1.4 + 0.5 * Math.sin(t * 3);
    poolW.opacity = 0.18 + lamp * 0.4; poolC.opacity = 0.18 + lamp * 0.38; poolO.opacity = 0.18 + lamp * 0.45;
    bayMat.emissiveIntensity = 0.3 + lamp * 0.8;
    lights.forEach((l) => (l.intensity = 45 + lamp * 160));
    lights2[0].intensity = 25 + lamp * 90;
    // owner: breathing, glances up at you when you are close
    const dx = e.px - ox, dz = e.pz - oz, near = Math.hypot(dx, dz) < 24 && e.pz > zB;
    const want = near ? Math.max(-0.9, Math.min(0.9, Math.atan2(dx, dz))) : 0;
    owner.head.rotation.y += (want - owner.head.rotation.y) * 0.08;
    const lookUp = near ? -0.02 : -0.22;
    owner.head.rotation.x += (lookUp - owner.head.rotation.x) * 0.06;
    owner.torso.rotation.x = -0.06 + Math.sin(t * 1.7) * 0.008;
    const tap = near ? 0 : Math.sin(t * 9) * 0.015;
    owner.elbowL.rotation.x = 0.62 + tap; owner.elbowR.rotation.x = 0.62 - tap;
    marker.position.y = FY + 2.65 + Math.sin(t * 2.2) * 0.08;
    marker.rotation.y = t * 1.5;
  };

  const zoneAt = (x: number, z: number): DealerZone | null => {
    if (x < x0 - 1 || x > x1 + 1 || z < zB || z > zF + 1.5) return null;
    if (Math.hypot(x - dk.x, z - (dk.z - 0.4)) < 6.2) return { kind: 'desk' };
    for (let i = 0; i < pads.length; i++) if (Math.hypot(x - pads[i].x, z - pads[i].z) < R + 4.2) return { kind: 'car', car: DEALER_CARS[i] };
    return null;
  };

  const map: DealerMapData = {
    name: DEALER.name, x0, x1, zF, zB, door: { x: door.x, w: door.w },
    bay: { x: bay.x, z: bay.z }, pads: pads.map((p) => ({ x: p.x, z: p.z })), desk: { x: dk.x, z: dk.z },
    pin: { x: cx, z: cz },
  };
  return { update, map, zoneAt };
}
