import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { loft, ring, zs, sampler, type Pt } from './playerCar';
import { headMat, playerTailMat, contactShadowMat } from './cars';
import type { CarSpec, CarId, EngineVoice } from './garage';

/**
 * DUNES 4X4 RENTALS: six dune-modified Gulf 4x4s. Each body is lofted from cross-sections and detailed per model
 * (grille / lamps / tail / accessories). All static parts are merged per material, so a whole vehicle costs ~15 draw calls.
 * Car-local axes match playerCar.ts: x = right, y = up, the nose faces -z, tyres touch y = 0. LHD (driver at x < 0).
 */
export type RentalId = 'lc200' | 'y61' | 'y62' | 'lc100' | 'pathfinder' | 'hilux';
export type RideId = CarId | RentalId;
export const RENTAL_IDS: RentalId[] = ['lc200', 'y61', 'y62', 'lc100', 'pathfinder', 'hilux'];
export const isRental = (id: string): id is RentalId => (RENTAL_IDS as string[]).includes(id);

export type RentalSpec = Omit<CarSpec, 'id' | 'price'> & { id: RentalId; price: number; paintHex: string };

const v8: EngineVoice = { mult: 0.74, sub: 0.5, w1: 'sawtooth', w2: 'sawtooth', lp: 0.72, vol: 1.15 };
const i6: EngineVoice = { mult: 0.86, sub: 0.5, w1: 'sawtooth', w2: 'square', lp: 0.85, vol: 1.1 };

function spec(
  id: RentalId, name: string, short: string, price: number, paintHex: string, wheelBase: number, maxSpeed: number, accel: number,
  eyeDy: number, engine: EngineVoice, leather: string, sheet: RentalSpec['sheet'],
): RentalSpec {
  return {
    id, name, short, tagline: 'DUNE-TUNED 4X4 RENTAL', price, paintHex, maxSpeed, accel, brake: 40, revMax: 12, wheelBase,
    grip: 7.4, slideGrip: 1.2, steerLo: 0.54, steerHi: 0.058, yawRate: 18, roll: 1.7, gearKmh: Math.round((maxSpeed * 3.6) / 5.6),
    hoodDy: eyeDy + 0.04, hoodDz: -0.1, chaseDy: 0.75, engine,
    cockpit: { eyeDy, leather, stitch: 'rgba(245,220,180,.6)', trim: 0xc9b27a, gauge: ['#7fc4ff', '#f6c35a', '#ff5d5d'], rpmMax: 7, wheelAccent: 0xd6b36a },
    sheet,
  };
}

export const RENTALS: Record<RentalId, RentalSpec> = {
  lc200: spec('lc200', 'Toyota Land Cruiser 200 V8', 'LC200 V8', 80, '#eef1f4', 2.9, 60, 22, 0.66, v8, '#6b4a2e',
    { engine: '5.7 L V8', drive: '4X4', zero100: '6.4 s', handling: 6, accel: 8, seats: 7, blurb: 'Wide, muscular and unstoppable. Bold 3-slat grille, projector LEDs, split tailgate.' }),
  y61: spec('y61', 'Nissan Patrol Y61 Super Safari', 'Y61 VTC 4800', 75, '#f1ede2', 2.97, 56, 21, 0.66, i6, '#4a3a2a',
    { engine: 'VTC 4800 I6', drive: '4X4', zero100: '7.9 s', handling: 6, accel: 7, seats: 7, blurb: 'The dune legend. Upright safari box, barn doors, rear spare, gold and red stripes.' }),
  y62: spec('y62', 'Nissan Patrol Y62 Platinum / Nismo', 'Y62 "STATION"', 85, '#232936', 3.07, 66, 24, 0.68, v8, '#7a5533',
    { engine: '5.6 L V8 NISMO', drive: '4X4', zero100: '5.9 s', handling: 6, accel: 9, seats: 8, blurb: 'Big luxury station. Chrome V-motion grille, C-shaped LEDs, fender vents.' }),
  lc100: spec('lc100', 'Land Cruiser 100 Series', 'LC100 "STATION"', 70, '#cdbf9f', 2.85, 55, 19, 0.6, v8, '#8a6a45',
    { engine: '4.7 L V8', drive: '4X4', zero100: '8.2 s', handling: 6, accel: 6, seats: 8, blurb: 'Clean 2000s classic. Wide grille, amber corners, hood bulge, two-tone cladding.' }),
  pathfinder: spec('pathfinder', 'Nissan Pathfinder Off-Road Spec', 'PATHFINDER', 65, '#1f5c8c', 2.7, 54, 20, 0.54, i6, '#23262d',
    { engine: '3.5 L V6', drive: '4X4', zero100: '7.6 s', handling: 7, accel: 6, seats: 5, blurb: 'Light and nimble. Tube bumper with winch, roof light bar, kicked-up quarter glass.' }),
  hilux: spec('hilux', 'Toyota Hilux 4x4 Double Cab', 'HILUX 4X4', 70, '#b8231c', 3.1, 55, 20, 0.62, i6, '#1d1f24',
    { engine: '4.0 L V6', drive: '4X4', zero100: '8.0 s', handling: 6, accel: 6, seats: 5, blurb: 'Open bed, roll bar with floodlights, trapezoid grille, big mudflaps.' }),
};

/* ------------------------------------------------------------------ shared materials */
const std = (color: number, roughness: number, metalness = 0.1) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
export const M4 = {
  black: std(0x0a0c10, 0.45, 0.35),
  matte: std(0x14161a, 0.85),
  tyre: std(0x111113, 0.95, 0),
  chrome: std(0xe3e8ee, 0.22, 0.75),
  gun: std(0x555c66, 0.4, 0.6),
  alloy: std(0xaab0b8, 0.35, 0.7),
  red: std(0xc51526, 0.4, 0.3),
  gold: std(0xd4a938, 0.35, 0.65),
  orange: std(0xf07a18, 0.6),
  seat: std(0x2a2420, 0.9),
  clad: std(0x6e6a62, 0.65, 0.2),
  clear: std(0xdfe6ee, 0.12, 0.4),
  amber: new THREE.MeshStandardMaterial({ color: 0x5a3000, emissive: 0xffa315, emissiveIntensity: 0.9 }),
  glass: new THREE.MeshStandardMaterial({ color: 0x122030, roughness: 0.06, metalness: 0.7, transparent: true, opacity: 0.42, depthWrite: false }),
};
const paintCache = new Map<string, THREE.Material>();
export const paint4 = (hex: string) => {
  let m = paintCache.get(hex);
  if (!m) paintCache.set(hex, (m = new THREE.MeshPhysicalMaterial({ color: hex, metalness: 0.45, roughness: 0.34, clearcoat: 0.9, clearcoatRoughness: 0.14, envMapIntensity: 1.1 })));
  return m;
};

/* ------------------------------------------------------------------ merge bucket */
const UP = new THREE.Vector3(0, 1, 0);
export class Bucket {
  private m = new Map<THREE.Material, THREE.BufferGeometry[]>();
  add(g: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    const t = g.index ? g.toNonIndexed() : g;
    for (const n of Object.keys(t.attributes)) if (n !== 'position' && n !== 'normal') t.deleteAttribute(n);
    if (rx || ry || rz) t.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
    t.translate(x, y, z);
    let l = this.m.get(mat);
    if (!l) this.m.set(mat, (l = []));
    l.push(t);
  }
  box(w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
    this.add(new THREE.BoxGeometry(w, h, d), mat, x, y, z, rx, ry, rz);
  }
  rbox(w: number, h: number, d: number, r: number, mat: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
    this.add(new RoundedBoxGeometry(w, h, d, 2, r), mat, x, y, z, rx, ry, rz);
  }
  /** round tube between two points */
  tube(a: number[], b: number[], r: number, mat: THREE.Material, seg = 7) {
    const va = new THREE.Vector3().fromArray(a), vb = new THREE.Vector3().fromArray(b), d = vb.clone().sub(va);
    const g = new THREE.CylinderGeometry(r, r, d.length(), seg);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d.normalize()));
    const c = va.add(vb).multiplyScalar(0.5);
    this.add(g, mat, c.x, c.y, c.z);
  }
  /** cylinder whose axis is z (lamps, badges) or x (drums) */
  disc(r: number, depth: number, mat: THREE.Material, x: number, y: number, z: number, axis: 'x' | 'z' = 'z', seg = 14) {
    const g = new THREE.CylinderGeometry(r, r, depth, seg);
    if (axis === 'z') g.rotateX(Math.PI / 2); else g.rotateZ(Math.PI / 2);
    this.add(g, mat, x, y, z);
  }
  /** flat polygon (x, y) extruded along z */
  poly(pts: Pt[], depth: number, mat: THREE.Material, z: number) {
    const s = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
    this.add(new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false }), mat, 0, 0, z - depth / 2);
  }
  build(parent: THREE.Object3D, cast = true) {
    for (const [mat, list] of this.m) {
      const g = mergeGeometries(list, false);
      list.forEach((x) => x.dispose());
      if (!g) continue;
      const mesh = new THREE.Mesh(g, mat);
      mesh.castShadow = cast && !(mat as THREE.Material).transparent;
      parent.add(mesh);
    }
    this.m.clear();
  }
}

/* ------------------------------------------------------------------ balloon sand tyre on a beadlock rim (axis = x, outer face +side) */
export function addWheel(b: Bucket, x: number, y: number, z: number, R: number, side: number, W = 0.4, bead: THREE.Material = M4.red) {
  const rim = R * 0.56, h = W / 2;
  const prof = [[rim, -h * 0.75], [R * 0.76, -h * 1.04], [R * 0.93, -h * 0.92], [R * 0.99, -h * 0.55], [R * 0.99, h * 0.55], [R * 0.93, h * 0.92], [R * 0.76, h * 1.04], [rim, h * 0.75]]
    .map(([r, a]) => new THREE.Vector2(r, a));
  const t = new THREE.LatheGeometry(prof, 22);
  t.rotateZ(Math.PI / 2);
  b.add(t, M4.tyre, x, y, z);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    for (const s of [-1, 1]) {
      const aa = a + (s > 0 ? Math.PI / 16 : 0);
      b.box(W * 0.4, 0.045, R * 0.2, M4.tyre, x + s * W * 0.21, y + Math.cos(aa) * R, z + Math.sin(aa) * R, aa);
    }
  }
  const out = x + side * h * 0.72;
  b.disc(rim, 0.05, M4.black, out - side * 0.05, y, z, 'x', 20);
  const br = new THREE.TorusGeometry(rim * 0.93, 0.032, 6, 22);
  br.rotateY(Math.PI / 2);
  b.add(br, bead, out + side * 0.01, y, z);
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; b.disc(0.016, 0.03, M4.chrome, out + side * 0.04, y + Math.cos(a) * rim * 0.93, z + Math.sin(a) * rim * 0.93, 'x', 6); }
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; b.box(0.035, rim * 0.72, 0.07, M4.alloy, out, y + Math.cos(a) * rim * 0.45, z + Math.sin(a) * rim * 0.45, a); }
  b.disc(rim * 0.24, 0.09, M4.gun, out + side * 0.02, y, z, 'x', 10);
}

/* ------------------------------------------------------------------ flexible whip flags: one mesh, vertices bent every frame */
export class Whips {
  readonly mesh: THREE.Mesh;
  private base: Float32Array;
  private h: Float32Array;
  constructor(mounts: [number, number, number][], height = 2.3) {
    const pos: number[] = [], col: number[] = [], h: number[] = [];
    const tri = (pts: number[][], c: THREE.Color) => {
      for (const p of pts) { pos.push(p[0], p[1], p[2]); col.push(c.r, c.g, c.b); h.push(Math.max(0, p[1] - p[3]) / height); }
    };
    mounts.forEach(([x, y, z], i) => {
      const pole = new THREE.Color(0x222222), flag = new THREE.Color(i % 2 ? 0xff6a13 : 0xe0182d), white = new THREE.Color(0xf4f4f4);
      const SEG = 8;
      for (let s = 0; s < SEG; s++) {
        const y0 = y + (s / SEG) * height, y1 = y + ((s + 1) / SEG) * height;
        for (const [ox, oz] of [[0.015, 0], [0, 0.015]]) {
          tri([[x - ox, y0, z - oz, y], [x + ox, y0, z + oz, y], [x + ox, y1, z + oz, y]], pole);
          tri([[x - ox, y0, z - oz, y], [x + ox, y1, z + oz, y], [x - ox, y1, z - oz, y]], pole);
        }
      }
      const top = y + height;
      tri([[x, top, z, y], [x, top - 0.18, z, y], [x, top - 0.11, z + 0.55, y]], flag);
      tri([[x, top - 0.18, z, y], [x, top - 0.34, z, y], [x, top - 0.23, z + 0.45, y]], white);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    this.base = Float32Array.from(pos);
    this.h = Float32Array.from(h);
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    this.mesh.frustumCulled = false;
  }
  update(bendX: number, bendZ: number, t: number) {
    const a = this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute, p = a.array as Float32Array;
    for (let i = 0; i < this.h.length; i++) {
      const k = this.h[i] * this.h[i], fl = Math.sin(t * 7 + i * 0.02 + this.base[i * 3] * 3) * 0.03 * k;
      p[i * 3] = this.base[i * 3] + bendX * k + fl;
      p[i * 3 + 1] = this.base[i * 3 + 1] - (Math.abs(bendX) + Math.abs(bendZ)) * k * 0.28;
      p[i * 3 + 2] = this.base[i * 3 + 2] + bendZ * k + fl * 0.6;
    }
    a.needsUpdate = true;
  }
}

/* ------------------------------------------------------------------ per-model dimensions */
interface Dim {
  L: number; hw: number; bot: number; belt: number; roof: number; hood: number; R: number;
  cowl: number; wsTop: number; roofEnd: number; glassEnd: number; pillars: number[]; boxy: number;
}
const DIM: Record<RentalId, Dim> = {
  lc200: { L: 4.95, hw: 1.0, bot: 0.62, belt: 1.39, roof: 2.02, hood: 1.3, R: 0.47, cowl: -1.05, wsTop: -0.45, roofEnd: 1.95, glassEnd: 2.36, pillars: [0.25, 1.35], boxy: 0.5 },
  y61: { L: 4.9, hw: 0.93, bot: 0.66, belt: 1.39, roof: 2.12, hood: 1.33, R: 0.48, cowl: -0.98, wsTop: -0.66, roofEnd: 2.32, glassEnd: 2.4, pillars: [0.22, 1.28], boxy: 1 },
  y62: { L: 5.12, hw: 1.02, bot: 0.64, belt: 1.42, roof: 2.05, hood: 1.34, R: 0.49, cowl: -1.1, wsTop: -0.4, roofEnd: 1.95, glassEnd: 2.46, pillars: [0.28, 1.45], boxy: 0 },
  lc100: { L: 4.89, hw: 0.97, bot: 0.6, belt: 1.33, roof: 1.98, hood: 1.24, R: 0.46, cowl: -1.0, wsTop: -0.42, roofEnd: 2.05, glassEnd: 2.36, pillars: [0.25, 1.32], boxy: 0.4 },
  pathfinder: { L: 4.5, hw: 0.92, bot: 0.6, belt: 1.27, roof: 1.87, hood: 1.18, R: 0.45, cowl: -0.95, wsTop: -0.38, roofEnd: 1.7, glassEnd: 2.14, pillars: [0.2, 1.2], boxy: 0.3 },
  hilux: { L: 5.3, hw: 0.94, bot: 0.66, belt: 1.36, roof: 1.96, hood: 1.27, R: 0.47, cowl: -1.22, wsTop: -0.62, roofEnd: 0.78, glassEnd: 0.92, pillars: [-0.02], boxy: 0.4 },
};

export interface Rental4x4 { group: THREE.Group; roof: THREE.Group; wheels: THREE.Group[]; wheelR: number; whips: Whips }

export function build4x4(id: RentalId, spin = true): Rental4x4 {
  const d = DIM[id], S = RENTALS[id];
  const { L, hw, bot, belt, roof, hood, R } = d;
  const nose = -L / 2, tail = L / 2, wz = S.wheelBase / 2, pickup = id === 'hilux';
  const group = new THREE.Group(); group.name = 'rental-' + id;
  const show = new THREE.Group(); show.name = 'roof'; group.add(show);
  const P = paint4(S.paintHex);
  const b = new Bucket(), t = new Bucket(); // b = always visible, t = hidden in the cockpit camera

  /* ---- lower body: lofted nose, open-cabin door skins, tail */
  const HULL4: Pt[] = [[0, 0], [0.8, 0], [0.95, 0.09], [1.0, 0.26], [0.99, 0.7], [0.955 + d.boxy * 0.02, 0.92], [0.8 + d.boxy * 0.1, 0.99], [0, 1]];
  const round = 1 - d.boxy;
  const front = sampler([
    [nose, hood - 0.1 - round * 0.08, bot + 0.04, hw * (0.9 - round * 0.07)],
    [nose + 0.14, hood - 0.03 - round * 0.03, bot, hw * (0.97 - round * 0.03)],
    [nose + 0.6, hood, bot, hw],
    [d.cowl, belt, bot, hw],
  ]);
  const rearStart = pickup ? d.glassEnd - 0.2 : 1.0;
  const sect = (z: number, yt: number, yb: number, w: number) => ({ z, pts: ring(HULL4, w, yb, yt) });
  b.add(loft(zs(nose, d.cowl, 0.09).map((z) => { const [yt, yb, w] = front(z); return sect(z, yt, yb, w); }), true, true), P);
  const cabEnd = pickup ? d.glassEnd : rearStart;
  for (const s of [-1, 1]) {
    b.box(0.13, belt - bot, cabEnd - d.cowl, P, s * (hw - 0.07), (belt + bot) / 2, (cabEnd + d.cowl) / 2);
    b.box(0.03, 0.025, cabEnd - d.cowl, M4.black, s * (hw - 0.01), belt + 0.005, (cabEnd + d.cowl) / 2); // window sill seal
    for (const z of [d.cowl + 0.08, d.pillars[0], pickup ? d.glassEnd - 0.1 : d.pillars[1]]) b.box(0.012, belt - bot - 0.16, 0.014, M4.black, s * (hw - 0.001), (belt + bot) / 2 + 0.05, z); // door seams
    for (const z of [d.pillars[0] - 0.22, pickup ? d.glassEnd - 0.3 : d.pillars[1] - 0.22]) b.rbox(0.035, 0.045, 0.17, 0.015, M4.chrome, s * (hw + 0.012), belt - 0.16, z);
    // side step
    b.tube([s * (hw + 0.04), bot - 0.04, -wz + R + 0.12], [s * (hw + 0.04), bot - 0.04, wz - R - 0.12], 0.055, M4.black);
    // mirrors
    t.tube([s * (hw - 0.02), belt + 0.06, d.cowl + 0.18], [s * (hw + 0.17), belt + 0.12, d.cowl + 0.2], 0.025, M4.black);
    t.rbox(0.13, 0.22, 0.16, 0.04, P, s * (hw + 0.22), belt + 0.14, d.cowl + 0.2);
  }
  b.box(hw * 1.8, 0.1, cabEnd - d.cowl, M4.matte, 0, bot + 0.05, (cabEnd + d.cowl) / 2); // cabin floor
  b.box(hw * 1.8, belt - bot - 0.06, 0.08, M4.matte, 0, (belt + bot) / 2, d.cowl); // firewall
  if (!pickup) {
    const rear = sampler([[rearStart, belt, bot, hw], [tail - 0.14, belt - round * 0.03, bot + 0.02, hw * (0.99 - round * 0.02)], [tail, belt - 0.06 - round * 0.08, bot + 0.1, hw * (0.93 - round * 0.05)]]);
    b.add(loft(zs(rearStart, tail, 0.12).map((z) => { const [yt, yb, w] = rear(z); return sect(z, yt, yb, w); }), true, true), P);
  } else {
    // open cargo bed
    const z0 = d.glassEnd + 0.04, len = tail - z0, zc = (z0 + tail) / 2;
    b.box(hw * 1.9, 0.09, len, M4.matte, 0, bot + 0.3, zc);
    for (const s of [-1, 1]) { b.rbox(0.16, belt - bot - 0.02, len, 0.04, P, s * (hw - 0.08), (belt + bot) / 2, zc); b.box(0.18, 0.04, len, M4.black, s * (hw - 0.08), belt + 0.01, zc); }
    b.box(hw * 1.9, belt - bot - 0.04, 0.09, P, 0, (belt + bot) / 2, tail - 0.04);
    b.box(hw * 1.9, belt - bot, 0.08, P, 0, (belt + bot) / 2, z0);
    b.box(0.36, 0.06, 0.02, M4.black, 0, belt - 0.14, tail + 0.01);
    // black roll bar with floodlights
    const rz = z0 + 0.22, ry = roof + 0.06;
    for (const s of [-1, 1]) {
      b.tube([s * (hw - 0.1), belt, rz], [s * (hw - 0.22), ry, rz], 0.055, M4.black);
      b.tube([s * (hw - 0.1), belt, rz + 0.65], [s * (hw - 0.2), ry - 0.25, rz + 0.05], 0.04, M4.black);
    }
    b.tube([-(hw - 0.22), ry, rz], [hw - 0.22, ry, rz], 0.055, M4.black);
    for (const x of [-0.45, -0.15, 0.15, 0.45]) { b.disc(0.09, 0.1, M4.black, x, ry + 0.11, rz); b.disc(0.07, 0.02, headMat, x, ry + 0.11, rz - 0.06); }
    // spare wheel + jerry cans in the bed
    b.rbox(0.18, 0.42, 0.34, 0.04, M4.red, -0.5, bot + 0.57, tail - 0.3);
    b.rbox(0.18, 0.42, 0.34, 0.04, M4.orange, 0.5, bot + 0.57, tail - 0.3);
  }

  /* ---- wheels, arches, flares, mudflaps */
  const wheels: THREE.Group[] = [];
  const wx = hw - 0.06;
  for (const z of [-wz, wz]) for (const s of [-1, 1]) {
    const arch = new THREE.CircleGeometry(R + 0.09, 20, 0, Math.PI);
    arch.rotateY((s * Math.PI) / 2);
    b.add(arch, M4.black, s * (hw + 0.004), R, z);
    const sh = new THREE.Shape();
    sh.absarc(0, 0, R + 0.2, 0.08, Math.PI - 0.08, false);
    sh.absarc(0, 0, R + 0.08, Math.PI - 0.08, 0.08, true);
    const fl = new THREE.ExtrudeGeometry(sh, { depth: 0.2, bevelEnabled: false, curveSegments: 12 });
    fl.rotateY(Math.PI / 2);
    b.add(fl, id === 'y62' || id === 'lc200' ? P : M4.black, s > 0 ? hw - 0.04 : -hw - 0.16, R, z);
    if (spin) {
      const wb = new Bucket(), g = new THREE.Group();
      addWheel(wb, 0, 0, 0, R, s);
      wb.build(g);
      g.position.set(s * wx, R, z);
      group.add(g); wheels.push(g);
    } else addWheel(b, s * wx, R, z, R, s);
    if (z > 0) b.box(0.4, 0.42, 0.03, M4.matte, s * wx, 0.48, z + R + 0.12);
    // long-travel coil-over + axle stubs
    for (let k = 0; k < 6; k++) { const c = new THREE.TorusGeometry(0.09, 0.022, 5, 10); c.rotateX(Math.PI / 2); b.add(c, M4.red, s * (hw - 0.4), R + 0.03 + k * 0.05, z); }
    b.tube([s * (hw - 0.4), R, z], [s * (hw - 0.4), bot + 0.2, z], 0.035, M4.chrome);
  }
  for (const z of [-wz, wz]) { b.tube([-wx, R, z], [wx, R, z], 0.06, M4.gun); b.add(new THREE.SphereGeometry(0.17, 10, 8), M4.gun, 0, R, z); }
  for (const s of [-1, 1]) b.box(0.12, 0.16, L - 0.8, M4.matte, s * 0.45, bot - 0.05, 0);
  // front skid plate + tow hooks
  b.box(hw * 1.3, 0.035, 0.62, M4.alloy, 0, bot - 0.08, nose + 0.24, -0.5);
  for (const s of [-1, 0, 1]) b.box(0.05, 0.02, 0.5, M4.black, s * 0.3, bot - 0.095, nose + 0.24, -0.5);
  for (const s of [-1, 1]) { b.box(0.08, 0.08, 0.1, M4.red, s * 0.42, bot + 0.02, nose - 0.14); b.box(0.08, 0.08, 0.1, M4.red, s * 0.42, bot + 0.06, tail + 0.1); }

  /* ---- greenhouse, pillars, roof */
  const gw = hw - 0.07, rw = gw - 0.12 + d.boxy * 0.07;
  const GL: Pt[] = [[0, 0], [1, 0], [0.99, 0.12], [rw / gw + 0.03, 0.9], [rw / gw, 1], [0, 1]];
  const glassSt = ([[d.cowl + 0.06, belt + 0.02], [d.wsTop, roof - 0.05], [d.roofEnd, roof - 0.05], [d.glassEnd, belt + 0.03]] as Pt[])
    .map(([z, top]) => ({ z, pts: ring(GL, gw * (top < roof - 0.2 ? 0.99 : 1), belt, top) }));
  t.add(loft(glassSt, true, true), M4.glass);
  const roofSt = [d.wsTop - 0.03, (d.wsTop + d.roofEnd) / 2, d.roofEnd + 0.03].map((z, i) => {
    const y = roof + (i === 1 ? 0.035 : 0);
    return { z, pts: [[rw + 0.04, y - 0.09], [rw - 0.06, y], [-rw + 0.06, y], [-rw - 0.04, y - 0.09]] as Pt[] };
  });
  t.add(loft(roofSt, true, true), id === 'pathfinder' ? M4.black : P);
  for (const s of [-1, 1]) {
    t.tube([s * gw, belt, d.cowl + 0.06], [s * rw, roof - 0.07, d.wsTop], 0.05, P);
    for (const z of d.pillars) t.tube([s * gw, belt, z], [s * rw, roof - 0.07, z], 0.045, M4.black);
    t.tube([s * gw, belt, d.glassEnd], [s * rw, roof - 0.07, d.roofEnd], 0.085, P);
    t.tube([s * rw, roof - 0.07, d.wsTop], [s * rw, roof - 0.07, d.roofEnd], 0.04, P);
  }
  if (id === 'pathfinder') for (const s of [-1, 1]) {
    // kicked-up rear quarter glass: painted wedge rising behind the rear door
    for (const [z, h, len] of [[d.pillars[1] + 0.12, 0.1, 0.24], [d.pillars[1] + 0.42, 0.17, 0.36]]) t.box(0.05, h, len, P, s * (gw - 0.005), belt + h / 2, z, 0, 0, s * 0.18);
  }

  /* ---- LHD interior seen through the glass */
  for (const x of [-0.42, 0.42]) for (const z of pickup ? [-0.2, 0.55] : [-0.15, 0.85]) {
    t.rbox(0.5, 0.14, 0.48, 0.05, M4.seat, x, bot + 0.45, z);
    t.rbox(0.48, 0.64, 0.13, 0.05, M4.seat, x, bot + 0.8, z + 0.28, 0.12);
    t.rbox(0.24, 0.18, 0.09, 0.03, M4.seat, x, bot + 1.22, z + 0.33);
  }
  t.rbox(gw * 1.9, 0.2, 0.34, 0.05, M4.matte, 0, belt - 0.05, d.cowl + 0.24);
  t.add(new THREE.TorusGeometry(0.18, 0.026, 8, 18), M4.black, -0.42, belt + 0.02, d.cowl + 0.5, -0.4);

  /* ---- front bumper, grille, lamps */
  const F = nose - 0.02, gy = bot + (hood - bot) * 0.58;
  group.userData.lamps = { x: hw * 0.76, y: gy + 0.1, z: F - 0.05 }; // headlight mount (see headlights.ts)
  const lamp = (pts: Pt[], mat: THREE.Material, z = F) => { for (const s of [-1, 1]) b.poly(pts.map(([x, y]) => [s * x, y] as Pt), 0.05, mat, z); };
  const bumper = (mat: THREE.Material) => b.rbox(hw * 1.92, 0.26, 0.26, 0.08, mat, 0, bot + 0.12, nose + 0.04);
  if (id === 'lc200') {
    bumper(P); b.box(1.1, 0.14, 0.03, M4.black, 0, bot + 0.12, nose - 0.1);
    b.poly([[-0.56, gy - 0.21], [0.56, gy - 0.21], [0.63, gy + 0.21], [-0.63, gy + 0.21]], 0.04, M4.black, F);
    for (const k of [-1, 0, 1]) b.rbox(1.14 + k * 0.05, 0.075, 0.07, 0.025, M4.chrome, 0, gy + k * 0.135, F - 0.03);
    lamp([[0.62, gy + 0.02], [0.92, gy + 0.04], [0.93, gy + 0.2], [0.65, gy + 0.19]], M4.clear);
    for (const s of [-1, 1]) { b.disc(0.055, 0.04, headMat, s * 0.73, gy + 0.11, F - 0.04); b.disc(0.045, 0.04, headMat, s * 0.85, gy + 0.12, F - 0.04); b.box(0.29, 0.02, 0.03, headMat, s * 0.775, gy + 0.19, F - 0.04, 0, 0, s * 0.06); }
  } else if (id === 'y61') {
    bumper(M4.chrome);
    b.box(1.06, 0.38, 0.04, M4.black, 0, gy, F);
    for (let x = -0.46; x <= 0.47; x += 0.115) b.box(0.032, 0.34, 0.04, M4.chrome, x, gy, F - 0.02);
    for (const s of [-1, 1]) b.box(0.065, 0.48, 0.05, M4.chrome, s * 0.17, gy, F - 0.05, 0, 0, -s * 0.66); // V-motion
    b.box(1.12, 0.035, 0.05, M4.chrome, 0, gy + 0.2, F - 0.03);
    for (const s of [-1, 1]) {
      b.rbox(0.28, 0.27, 0.05, 0.05, M4.chrome, s * 0.71, gy, F);
      b.rbox(0.23, 0.22, 0.05, 0.04, M4.clear, s * 0.71, gy, F - 0.02);
      b.disc(0.08, 0.04, headMat, s * 0.71, gy, F - 0.05);
      b.box(0.08, 0.2, 0.05, M4.amber, s * 0.89, gy, F + 0.02);
    }
  } else if (id === 'y62') {
    bumper(P); b.box(1.3, 0.1, 0.03, M4.chrome, 0, bot + 0.07, nose - 0.1);
    for (const s of [-1, 1]) b.box(0.22, 0.14, 0.04, M4.black, s * 0.74, bot + 0.15, nose - 0.09);
    b.poly([[-0.4, gy - 0.28], [0.4, gy - 0.28], [0.62, gy + 0.22], [-0.62, gy + 0.22]], 0.04, M4.black, F);
    for (let k = -2; k <= 2; k++) b.box(0.94 + k * 0.1, 0.018, 0.03, M4.gun, 0, gy + k * 0.09, F - 0.025);
    for (const s of [-1, 1]) b.rbox(0.1, 0.64, 0.07, 0.03, M4.chrome, s * 0.3, gy - 0.02, F - 0.05, 0, 0, -s * 0.6);
    b.rbox(1.22, 0.06, 0.07, 0.025, M4.chrome, 0, gy + 0.23, F - 0.03);
    b.disc(0.085, 0.03, M4.red, 0, gy + 0.03, F - 0.08);
    lamp([[0.63, gy + 0.04], [0.92, gy + 0.08], [0.92, gy + 0.23], [0.66, gy + 0.21]], M4.clear);
    for (const s of [-1, 1]) {
      b.disc(0.06, 0.04, headMat, s * 0.74, gy + 0.14, F - 0.04);
      // C-shaped daytime running lamps
      b.box(0.04, 0.22, 0.04, headMat, s * 0.9, gy + 0.1, F - 0.04);
      for (const y of [-0.01, 0.21]) b.box(0.17, 0.035, 0.04, headMat, s * 0.83, gy + y, F - 0.04);
      // fender vents
      for (let k = 0; k < 3; k++) b.box(0.02, 0.035, 0.24 - k * 0.04, k === 1 ? M4.black : M4.chrome, s * (hw + 0.008), belt - 0.14 - k * 0.045, d.cowl - 0.16);
    }
  } else if (id === 'lc100') {
    bumper(M4.clad);
    b.box(1.16, 0.31, 0.04, M4.black, 0, gy, F);
    for (let k = -2; k <= 2; k++) b.box(1.12, 0.024, 0.04, M4.chrome, 0, gy + k * 0.056, F - 0.02);
    for (const y of [-0.165, 0.165]) b.rbox(1.22, 0.045, 0.06, 0.02, M4.chrome, 0, gy + y, F - 0.02);
    b.disc(0.07, 0.03, M4.chrome, 0, gy, F - 0.05);
    for (const s of [-1, 1]) {
      b.rbox(0.22, 0.25, 0.05, 0.04, M4.clear, s * 0.73, gy, F);
      b.disc(0.065, 0.04, headMat, s * 0.73, gy, F - 0.03);
      b.rbox(0.1, 0.24, 0.1, 0.03, M4.amber, s * 0.9, gy, F + 0.04);
      b.box(0.014, 0.24, cabEnd - d.cowl - 0.05, M4.clad, s * (hw + 0.004), bot + 0.14, (cabEnd + d.cowl) / 2); // dual-tone cladding
      b.box(0.014, 0.24, tail - wz - R - 0.2, M4.clad, s * (hw - 0.005), bot + 0.16, tail - (tail - wz - R - 0.2) / 2 - 0.05);
    }
    b.rbox(0.9, 0.11, 1.0, 0.05, P, 0, hood + 0.005, nose + 0.82, 0.04); // hood bulge
  } else if (id === 'pathfinder') {
    b.box(1.02, 0.34, 0.04, M4.black, 0, gy, F);
    for (let k = -1; k <= 1; k++) for (const s of [-1, 1]) b.box(0.52, 0.042, 0.05, M4.chrome, s * 0.25, gy + k * 0.105, F - 0.025, 0, 0, s * 0.2); // angled 3-bar
    b.disc(0.075, 0.03, M4.chrome, 0, gy, F - 0.06);
    for (const s of [-1, 1]) { b.rbox(0.27, 0.2, 0.05, 0.05, M4.clear, s * 0.68, gy + 0.02, F); b.disc(0.06, 0.04, headMat, s * 0.68, gy + 0.02, F - 0.03); b.box(0.07, 0.17, 0.05, M4.amber, s * 0.85, gy + 0.02, F + 0.03); }
    // tubular steel bumper + winch
    const z = nose - 0.2;
    b.box(hw * 1.5, 0.14, 0.2, M4.black, 0, bot + 0.04, nose - 0.04);
    b.tube([-hw * 0.95, bot + 0.1, z], [hw * 0.95, bot + 0.1, z], 0.05, M4.black);
    for (const s of [-1, 1]) { b.tube([s * 0.52, bot + 0.05, z], [s * 0.42, gy + 0.22, z + 0.04], 0.045, M4.black); b.tube([s * 0.95 * hw, bot + 0.1, z], [s * hw, bot + 0.18, nose + 0.2], 0.045, M4.black); }
    b.tube([-0.42, gy + 0.22, z + 0.04], [0.42, gy + 0.22, z + 0.04], 0.045, M4.black);
    b.disc(0.085, 0.36, M4.gun, 0, bot + 0.2, z + 0.05, 'x');
    b.disc(0.095, 0.16, M4.red, 0, bot + 0.2, z + 0.05, 'x');
  } else {
    bumper(M4.black);
    b.poly([[-0.4, gy - 0.3], [0.4, gy - 0.3], [0.66, gy + 0.16], [-0.66, gy + 0.16]], 0.05, M4.chrome, F);
    b.poly([[-0.35, gy - 0.25], [0.35, gy - 0.25], [0.57, gy + 0.11], [-0.57, gy + 0.11]], 0.05, M4.black, F - 0.015);
    for (let k = -2; k <= 1; k++) b.box(0.84 + k * 0.12, 0.022, 0.03, M4.gun, 0, gy + k * 0.085, F - 0.05);
    b.rbox(0.28, 0.13, 0.03, 0.05, M4.chrome, 0, gy - 0.02, F - 0.06);
    lamp([[0.65, gy + 0.03], [0.89, gy + 0.08], [0.9, gy + 0.2], [0.66, gy + 0.17]], M4.clear);
    for (const s of [-1, 1]) { b.disc(0.05, 0.04, headMat, s * 0.74, gy + 0.11, F - 0.04); b.box(0.2, 0.025, 0.03, headMat, s * 0.775, gy + 0.175, F - 0.04, 0, 0, s * 0.16); b.disc(0.06, 0.04, M4.amber, s * 0.72, bot + 0.14, nose - 0.1); }
  }

  /* ---- rear: bumper, lamps, tailgate / barn doors */
  const B = tail + 0.015, ty = belt - 0.24;
  b.rbox(hw * 1.9, 0.2, 0.22, 0.07, id === 'y61' || id === 'hilux' ? M4.chrome : id === 'lc100' ? M4.clad : M4.black, 0, bot + 0.1, tail);
  for (const s of [-1, 1]) {
    if (id === 'y62') { b.box(0.52, 0.13, 0.05, playerTailMat, s * 0.62, ty + 0.06, B); b.box(0.5, 0.075, 0.05, M4.clear, s * 0.61, ty - 0.05, B); }
    else if (id === 'lc200') { b.box(0.36, 0.2, 0.05, playerTailMat, s * 0.72, ty, B); b.box(0.3, 0.045, 0.06, M4.clear, s * 0.72, ty - 0.03, B); }
    else if (pickup) { b.box(0.13, 0.42, 0.05, playerTailMat, s * (hw - 0.09), ty, B); b.box(0.13, 0.09, 0.06, M4.clear, s * (hw - 0.09), ty - 0.06, B); }
    else { b.box(0.14, 0.44, 0.05, playerTailMat, s * (hw - 0.17), ty, B); b.box(0.14, 0.11, 0.06, M4.amber, s * (hw - 0.17), ty - 0.04, B); }
  }
  if (id === 'lc200') { b.box(hw * 1.72, 0.018, 0.02, M4.black, 0, ty - 0.17, B); b.box(0.7, 0.045, 0.04, M4.chrome, 0, ty + 0.06, B); }
  if (id === 'y61') {
    b.box(0.018, belt - bot - 0.14, 0.02, M4.black, 0.18, (belt + bot) / 2 + 0.05, B);
    const spare = new Bucket(); addWheel(spare, 0, 0, 0, 0.42, 1, 0.3, M4.chrome);
    const tmp = new THREE.Group(); spare.build(tmp);
    for (const m of tmp.children as THREE.Mesh[]) { m.geometry.rotateY(-Math.PI / 2); b.add(m.geometry, m.material as THREE.Material, 0.34, belt - 0.1, tail + 0.18); }
    for (const s of [-1, 1]) for (const [y, h, mat] of [[belt - 0.2, 0.07, M4.gold], [belt - 0.29, 0.045, M4.red], [belt - 0.355, 0.02, M4.gold]] as [number, number, THREE.Material][]) {
      b.box(0.012, h, tail - wz + 1.7, mat, s * (hw + 0.008), y, 0.45);
      b.box(0.012, h, 0.8, mat, s * (hw + 0.006), y - 0.07, -1.45, 0.12);
    }
  }

  /* ---- roof rack, sand ladders, snorkel, light bar, antenna */
  const rz0 = d.wsTop + 0.12, rz1 = d.roofEnd - 0.1, ry = roof + 0.14;
  if (!pickup) {
    for (const s of [-1, 1]) { t.tube([s * (rw - 0.02), ry, rz0], [s * (rw - 0.02), ry, rz1], 0.028, M4.black); for (const z of [rz0 + 0.1, (rz0 + rz1) / 2, rz1 - 0.1]) t.tube([s * (rw - 0.02), roof - 0.04, z], [s * (rw - 0.02), ry, z], 0.025, M4.black); }
    for (let z = rz0; z <= rz1 + 0.01; z += (rz1 - rz0) / 5) t.tube([-rw, ry - 0.03, z], [rw, ry - 0.03, z], 0.022, M4.black);
    for (const s of [-1, 1]) { t.rbox(0.28, 0.05, 1.1, 0.02, M4.orange, s * 0.42, ry + 0.04, rz0 + 0.75); for (let k = 0; k < 7; k++) t.box(0.22, 0.02, 0.04, M4.matte, s * 0.42, ry + 0.072, rz0 + 0.32 + k * 0.14); }
    t.rbox(0.9, 0.2, 0.5, 0.08, M4.matte, 0, ry + 0.1, rz1 - 0.35);
  }
  if (id === 'pathfinder' || id === 'y61' || id === 'lc100') {
    t.rbox(rw * 1.7, 0.09, 0.1, 0.03, M4.black, 0, ry + 0.09, rz0 - 0.04);
    for (let k = -4; k <= 4; k++) t.box(0.11, 0.05, 0.02, headMat, k * rw * 0.18, ry + 0.09, rz0 - 0.1);
  }
  // snorkel up the right-hand A-pillar
  t.tube([hw + 0.06, belt - 0.06, d.cowl - 0.35], [hw + 0.06, belt + 0.02, d.cowl + 0.02], 0.055, M4.black);
  t.tube([hw + 0.06, belt + 0.02, d.cowl + 0.02], [rw + 0.12, roof - 0.02, d.wsTop + 0.02], 0.055, M4.black);
  t.rbox(0.14, 0.15, 0.17, 0.05, M4.black, rw + 0.12, roof + 0.03, d.wsTop);

  b.build(group);
  t.build(show);

  const whipZ = tail - 0.14;
  const whips = new Whips([[-hw + 0.08, belt, whipZ], [hw - 0.08, belt, whipZ]]);
  group.add(whips.mesh);

  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(3.3, L + 1.6), contactShadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.03;
  shadow.renderOrder = 4;
  group.add(shadow);
  return { group, roof: show, wheels, wheelR: R, whips };
}
