import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { sampler, loft, ring, ringHalf, zs, HULL, GLASS, type Pt } from './playerCar';

/**
 * The three APEX MOTORS cars, true-to-scale and left-hand-drive (1 unit = 1 m, x = right, y = up, the car faces -z, tyre contact at y = 0).
 * They use the same sculpted-loft technique as the stock sedan but with their own silhouettes and details:
 *   suv .......... 5.1 m x 2.1 m x 1.80 m  tall wagon, roof rails, chrome grille, side steps
 *   roadster ..... 4.4 m x 1.95 m x 1.15 m open top, low windscreen, twin roll-hoop fairings, round lamps
 *   supercar ..... 4.7 m x 2.12 m x 1.12 m cab-forward wedge, side intakes, big rear wing, diffuser
 * Everything that would block the cockpit camera (roof, pillars, see-through interior, seats) lives in the group "roof".
 */
export type LuxId = 'suv' | 'roadster' | 'supercar';
export interface LuxMats { head: THREE.Material; tail: THREE.Material; shadow: THREE.Material }
export interface LuxCar { group: THREE.Group; roof: THREE.Group }

/** stock-sedan body keys: [z, crest y, bottom y, half width, centre dip] */
const BASE: number[][] = [
  [-2.29, 0.5, 0.34, 0.66, 0], [-2.25, 0.58, 0.29, 0.79, 0], [-2.14, 0.66, 0.24, 0.88, 0.02], [-1.9, 0.71, 0.2, 0.935, 0.045],
  [-1.5, 0.77, 0.18, 0.958, 0.055], [-1.12, 0.79, 0.18, 0.96, 0.06], [-0.7, 0.84, 0.18, 0.96, 0], [0, 0.89, 0.18, 0.96, 0],
  [0.7, 0.93, 0.18, 0.96, 0], [1.2, 0.96, 0.18, 0.96, 0.02], [1.55, 0.975, 0.18, 0.958, 0.055], [1.95, 0.96, 0.2, 0.94, 0.045],
  [2.17, 0.93, 0.26, 0.89, 0.025], [2.25, 0.9, 0.3, 0.84, 0.01], [2.29, 0.86, 0.33, 0.76, 0],
];
const xform = (sz: number, cs: number, cd: number, bd: number, sw: number) => BASE.map(([z, c, b, w, d]) => [z * sz, c * cs + cd, b + bd, w * sw, d]);

interface Cfg {
  keys: number[][];
  zf: number; zr: number; // the open-cabin "door" section spans zf..zr; the nose hull ends at zf, the tail hull starts at zr
  roof: number[][]; // [z, glasshouse height above the belt, half width]; empty = open top
  wheelR: number; axleZ: [number, number]; axleX: number; tyreW: [number, number];
  paint: number; clearcoat: number; metal: number; rough: number;
  shadow: [number, number];
}
const CFG: Record<LuxId, Cfg> = {
  suv: {
    keys: xform(1.12, 1.12, 0.16, 0.16, 1.07), zf: -1.3, zr: 1.45,
    roof: [[-1.3, 0.05, 0.9], [-1.05, 0.3, 0.89], [-0.75, 0.56, 0.86], [-0.5, 0.63, 0.84], [0.9, 0.65, 0.84], [2.0, 0.63, 0.82], [2.3, 0.52, 0.8], [2.5, 0.3, 0.76]],
    wheelR: 0.4, axleZ: [-1.62, 1.62], axleX: 0.9, tyreW: [1.1, 1.1],
    paint: 0xb7a37a, clearcoat: 1, metal: 0.7, rough: 0.28, shadow: [2.8, 6.1],
  },
  roadster: {
    keys: xform(0.96, 0.9, -0.02, 0.0, 1.03), zf: -1.0, zr: 0.55, roof: [],
    wheelR: 0.345, axleZ: [-1.32, 1.3], axleX: 0.86, tyreW: [1.0, 1.15],
    paint: 0x0f5bd8, clearcoat: 1, metal: 0.65, rough: 0.24, shadow: [2.5, 5.3],
  },
  supercar: {
    keys: [
      [-2.35, 0.34, 0.2, 0.78, 0], [-2.3, 0.42, 0.17, 0.9, 0], [-2.1, 0.5, 0.14, 0.98, 0.02], [-1.6, 0.56, 0.12, 1.02, 0.04], [-1.1, 0.64, 0.12, 1.04, 0.05],
      [-0.7, 0.74, 0.12, 1.05, 0], [-0.2, 0.8, 0.12, 1.05, 0], [0.5, 0.84, 0.12, 1.06, 0], [1.1, 0.88, 0.12, 1.06, 0.02],
      [1.7, 0.9, 0.12, 1.05, 0.03], [2.1, 0.88, 0.14, 1.0, 0.03], [2.3, 0.82, 0.18, 0.92, 0.02], [2.35, 0.76, 0.2, 0.84, 0],
    ],
    zf: -1.0, zr: 0.95,
    roof: [[-1.0, 0.04, 0.88], [-0.78, 0.2, 0.86], [-0.5, 0.31, 0.8], [-0.15, 0.34, 0.76], [0.35, 0.33, 0.74], [0.8, 0.22, 0.7], [1.0, 0.04, 0.68]],
    wheelR: 0.355, axleZ: [-1.48, 1.45], axleX: 0.9, tyreW: [1.05, 1.4],
    paint: 0xf26a00, clearcoat: 1, metal: 0.55, rough: 0.2, shadow: [2.7, 5.5],
  },
};

export function buildLuxCar(id: LuxId, mats: LuxMats): LuxCar {
  const cfg = CFG[id];
  const car = new THREE.Group();
  car.name = 'luxCar-' + id;
  const show = new THREE.Group();
  show.name = 'roof';
  car.add(show);
  const BODY = sampler(cfg.keys);
  const L = cfg.keys[cfg.keys.length - 1][0]; // tail z
  const NOSE = cfg.keys[0][0];
  const open = cfg.roof.length === 0;

  /* ---------------------------------------------------------------- materials */
  const paint = new THREE.MeshPhysicalMaterial({ color: cfg.paint, metalness: cfg.metal, roughness: cfg.rough, clearcoat: 0.9, clearcoatRoughness: 0.14, envMapIntensity: 1.15 });
  const black = new THREE.MeshStandardMaterial({ color: 0x07080b, roughness: 0.35, metalness: 0.4 });
  const matte = new THREE.MeshStandardMaterial({ color: 0x0a0b0e, roughness: 0.85, metalness: 0.1 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xdfe5ec, roughness: 0.25, metalness: 0.7 });
  const gun = new THREE.MeshStandardMaterial({ color: id === 'supercar' ? 0x15171c : 0x4a515c, roughness: 0.4, metalness: 0.6 });
  const tyre = new THREE.MeshStandardMaterial({ color: 0x0b0b0d, roughness: 0.92, metalness: 0 });
  const caliper = new THREE.MeshStandardMaterial({ color: id === 'supercar' ? 0xffb000 : 0xc8102e, roughness: 0.4, metalness: 0.4 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x0c141f, roughness: 0.06, metalness: 0.7, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.FrontSide });
  const glassDbl = glass.clone(); glassDbl.side = THREE.DoubleSide; glassDbl.opacity = 0.2;
  const mirrorGlass = new THREE.MeshStandardMaterial({ color: 0x0b1118, roughness: 0.05, metalness: 1 });
  const showDark = new THREE.MeshBasicMaterial({ color: 0x05070a, side: THREE.BackSide });
  const seatCol = id === 'suv' ? 0xb99a72 : id === 'roadster' ? 0x7a1428 : 0x0e1014;
  const showSeat = new THREE.MeshStandardMaterial({ color: seatCol, roughness: 0.85 });
  const arch = new THREE.MeshBasicMaterial({ color: 0x030304, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  const lensDark = new THREE.MeshStandardMaterial({ color: 0x0a0d12, roughness: 0.1, metalness: 0.8 });

  const put = <T extends THREE.Object3D>(o: T, x: number, y: number, z: number, parent: THREE.Object3D = car) => { o.position.set(x, y, z); parent.add(o); return o; };
  const mesh = (geo: THREE.BufferGeometry, m: THREE.Material, cast = false) => { const o = new THREE.Mesh(geo, m); o.castShadow = cast; return o; };
  const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number, parent?: THREE.Object3D) => put(mesh(new THREE.BoxGeometry(w, h, d), m), x, y, z, parent);
  const rbox = (w: number, h: number, d: number, r: number, m: THREE.Material, x: number, y: number, z: number, parent?: THREE.Object3D) => put(mesh(new RoundedBoxGeometry(w, h, d, 2, r), m), x, y, z, parent);
  const upV = new THREE.Vector3(0, 1, 0), dv = new THREE.Vector3();
  const bar = (a: THREE.Vector3, b: THREE.Vector3, w: number, d: number, m: THREE.Material, parent: THREE.Object3D) => {
    dv.subVectors(b, a);
    const len = dv.length();
    const o = mesh(new THREE.BoxGeometry(w, len, d), m);
    o.position.copy(a).addScaledVector(dv, 0.5);
    o.quaternion.setFromUnitVectors(upV, dv.normalize());
    parent.add(o);
    return o;
  };
  const crest = (z: number) => BODY(z)[0];
  const sideX = (z: number, y: number) => {
    const [yt, yb, w] = BODY(z);
    const f = (y - yb) / (yt - yb);
    for (let i = 0; i < HULL.length - 1; i++) {
      const [x0, y0] = HULL[i], [x1, y1] = HULL[i + 1];
      if (f >= y0 && f <= y1 && y1 > y0) return w * (x0 + ((x1 - x0) * (f - y0)) / (y1 - y0));
    }
    return w * 0.9;
  };

  /* ---------------------------------------------------------------- lower body */
  const hullSt = (a: number, b: number) => zs(a, b, 0.05).map((z) => { const [yt, yb, w, dip] = BODY(z); return { z, pts: ring(HULL, w, yb, yt, dip) }; });
  car.add(mesh(loft(hullSt(NOSE, cfg.zf), true, true), paint, true), mesh(loft(hullSt(cfg.zr, L), true, true), paint, true));
  const XI = 0.8;
  for (const s of [-1, 1]) {
    const st = zs(cfg.zf, cfg.zr, 0.07).map((z) => {
      const [yt, yb, w] = BODY(z);
      const half = ringHalf(HULL, w, yb, yt, 0).map(([x, y]) => [Math.max(x, XI), y] as Pt);
      return { z, pts: s > 0 ? half : half.map(([x, y]) => [-x, y] as Pt).reverse() };
    });
    car.add(mesh(loft(st, true, false), paint, true));
  }
  const bottom = BODY(0)[1];
  box(1.6, 0.24, cfg.zr - cfg.zf, matte, 0, bottom + 0.12, (cfg.zf + cfg.zr) / 2);
  box(1.5, 0.07, L - NOSE - 0.5, matte, 0, bottom - 0.02, (L + NOSE) / 2);

  /* ---------------------------------------------------------------- glasshouse (glass + painted roof + pillars + see-through interior) */
  const SEAT_Z = id === 'supercar' ? -0.1 : id === 'roadster' ? -0.05 : 0.15;
  const beltY = (z: number) => crest(z) - 0.03;
  let roofTop = 0; // SUV roof height at the tail (for the roof-top spoiler)
  if (!open) {
    const R = sampler(cfg.roof);
    const gz0 = cfg.roof[0][0], gz1 = cfg.roof[cfg.roof.length - 1][0];
    const GH = (z: number) => { const [h, hw] = R(z); const b = beltY(z); return [b + h, b, hw]; };
    roofTop = GH(gz1 - 0.3)[0];
    const ghSt = zs(gz0, gz1, 0.07).map((z) => { const [yt, yb, w] = GH(z); return { z, pts: ring(GLASS, w, yb, yt) }; });
    const gh = mesh(loft(ghSt, true, true), glass);
    gh.renderOrder = 10;
    car.add(gh);
    // painted roof panel
    const rz0 = gz0 + (gz1 - gz0) * 0.22, rz1 = gz1 - (gz1 - gz0) * (id === 'supercar' ? 0.2 : 0.12);
    const roofSt = zs(rz0, rz1, 0.07).map((z) => {
      const [yt, yb, w] = GH(z);
      const full = ring(GLASS, w, yb, yt);
      return { z, pts: [4, 5, 6, 7, 8].map((i) => [full[i][0] * 1.012, full[i][1] + 0.004] as Pt) };
    });
    const roofMat = paint.clone(); roofMat.side = THREE.DoubleSide;
    show.add(mesh(loft(roofSt, false, false), roofMat, true));
    // pillars
    const a0 = gz0, a1 = cfg.roof[Math.min(3, cfg.roof.length - 1)][0];
    const cz1 = gz1 - 0.02, cz0 = gz1 - (id === 'suv' ? 0.55 : 0.4);
    for (const s of [-1, 1]) {
      const g0 = GH(a0), g1 = GH(a1);
      bar(new THREE.Vector3(s * (g0[2] - 0.02), g0[1] + 0.02, a0), new THREE.Vector3(s * (g1[2] - 0.08), g1[0] - 0.04, a1), 0.05, 0.04, black, show);
      const c0 = GH(cz1), c1 = GH(cz0);
      bar(new THREE.Vector3(s * (c0[2] - 0.04), c0[1] + 0.02, cz1), new THREE.Vector3(s * (c1[2] - 0.06), c1[0] - 0.03, cz0), 0.07, 0.05, paint, show);
      if (id === 'suv') { // B-pillar + silver roof rails
        const b0 = GH(0.55), b1 = GH(0.5);
        bar(new THREE.Vector3(s * b0[2], b0[1] + 0.03, 0.55), new THREE.Vector3(s * (b1[2] - 0.05), b1[0] - 0.03, 0.5), 0.055, 0.035, black, show);
        const ry = GH(0.9)[0] + 0.045;
        box(0.035, 0.035, 2.35, chrome, s * 0.68, ry, 0.95, show);
        for (const z of [-0.2, 2.0]) box(0.035, 0.05, 0.07, chrome, s * 0.68, ry - 0.03, z, show);
      }
    }
    // dark see-through cabin + seats
    const tub = new THREE.Mesh(gh.geometry, showDark);
    const avgB = beltY((gz0 + gz1) / 2);
    tub.scale.setScalar(0.94);
    tub.position.set(0, avgB * 0.06, ((gz0 + gz1) / 2) * 0.06);
    show.add(tub);
    const sy = avgB;
    for (const x of [-0.38, 0.38]) {
      rbox(0.5, 0.6, 0.12, 0.05, showSeat, x, sy + 0.1, SEAT_Z + 0.35, show);
      rbox(0.5, 0.12, 0.52, 0.05, showSeat, x, sy - 0.26, SEAT_Z - 0.05, show);
    }
    if (id === 'suv') {
      rbox(1.4, 0.6, 0.12, 0.05, showSeat, 0, sy + 0.1, 1.45, show);
      rbox(1.4, 0.12, 0.5, 0.05, showSeat, 0, sy - 0.26, 0.95, show);
    }
  } else {
    // windscreen only: a raked pane between low chrome A-post frames, then an open cockpit tub
    const wz0 = -0.92, wz1 = -0.56, by = beltY(-0.8), wh = 0.4;
    const ang = Math.atan2(wz1 - wz0, wh);
    const wp = mesh(new THREE.PlaneGeometry(1.58, Math.hypot(wz1 - wz0, wh)), glassDbl);
    wp.rotation.x = -ang;
    wp.renderOrder = 10;
    put(wp, 0, by + wh / 2, (wz0 + wz1) / 2);
    for (const s of [-1, 1]) bar(new THREE.Vector3(s * 0.8, by, wz0), new THREE.Vector3(s * 0.76, by + wh, wz1), 0.045, 0.04, chrome, car);
    bar(new THREE.Vector3(-0.77, by + wh, wz1), new THREE.Vector3(0.77, by + wh, wz1), 0.03, 0.035, chrome, car);
    // cockpit tub, seats, roll-hoop fairings (hidden in the cockpit camera)
    const fl = 0.3;
    box(1.58, 0.04, cfg.zr - cfg.zf, showSeat, 0, fl, (cfg.zf + cfg.zr) / 2, show);
    for (const s of [-1, 1]) box(0.04, 0.5, cfg.zr - cfg.zf, showSeat, s * 0.79, fl + 0.25, (cfg.zf + cfg.zr) / 2, show);
    box(1.58, 0.5, 0.04, showSeat, 0, fl + 0.25, cfg.zr - 0.02, show);
    for (const x of [-0.38, 0.38]) {
      rbox(0.5, 0.52, 0.12, 0.05, showSeat, x, beltY(0), SEAT_Z + 0.25, show);
      rbox(0.5, 0.12, 0.5, 0.05, showSeat, x, fl + 0.18, SEAT_Z - 0.1, show);
      const hump = mesh(new THREE.CapsuleGeometry(0.17, 0.2, 4, 12), paint, true); // headrest fairing
      hump.rotation.x = Math.PI / 2 - 0.2;
      put(hump, x * 1.12, beltY(0.4) + 0.19, 0.5, show);
    }
    const swh = mesh(new THREE.TorusGeometry(0.17, 0.018, 8, 24), showSeat);
    swh.rotation.x = -0.45;
    put(swh, -0.36, 0.78, -0.4, show);
    box(1.3, 0.1, 0.3, showSeat, 0, 0.68, -0.62, show); // dash top
  }

  /* ---------------------------------------------------------------- flank details */
  for (const s of [-1, 1]) {
    for (const z of [-0.1, 0.8].map((v) => v * (id === 'roadster' ? 0.6 : 1))) rbox(0.012, 0.024, 0.16, 0.006, chrome, s * (sideX(z, crest(z) - 0.12) + 0.008), crest(z) - 0.12, z, car);
    const mz = id === 'supercar' ? -0.82 : id === 'roadster' ? -0.74 : -0.95;
    const my = crest(mz) + (id === 'suv' ? 0.28 : 0.1);
    const mx = s * (sideX(mz, crest(mz) - 0.1) + 0.08);
    const housing = mesh(new THREE.SphereGeometry(1, 18, 12), id === 'supercar' ? black : paint, true);
    housing.scale.set(0.055, 0.045, 0.1);
    put(housing, mx, my, mz);
    const mg = mesh(new THREE.PlaneGeometry(0.1, 0.075), mirrorGlass);
    mg.rotation.y = -s * 0.2;
    put(mg, mx, my, mz + 0.098);
    box(0.1, 0.02, 0.05, black, mx - s * 0.05, my - 0.07, mz + 0.02);
    box(0.02, 0.06, cfg.zr - cfg.zf, black, s * (sideX(0, bottom + 0.1) - 0.003), bottom + 0.09, (cfg.zf + cfg.zr) / 2); // black sill
  }

  /* ---------------------------------------------------------------- nose + tail (per model) */
  const noseZ = NOSE;
  const headStrip = (x: number, y: number, z: number, w: number, yaw: number) => {
    const hl = new THREE.Group();
    hl.position.set(x, y, z);
    hl.rotation.y = yaw;
    car.add(hl);
    rbox(w, 0.062, 0.1, 0.02, lensDark, 0, 0, 0, hl);
    box(w - 0.04, 0.014, 0.012, mats.head, 0, 0.012, -0.05, hl);
    for (let i = 0; i < 3; i++) box(0.05, 0.022, 0.012, mats.head, -w / 3 + (i * w) / 3, -0.014, -0.05, hl);
    return hl;
  };
  const tailBar = (w: number, y: number, z: number, h = 0.022) => box(w, h, 0.03, mats.tail, 0, y, z);
  const tipAt = (x: number, y: number, z: number, r = 0.05) => {
    const tip = mesh(new THREE.CylinderGeometry(r, r * 1.1, 0.14, 24, 1, true), chrome);
    tip.rotation.x = Math.PI / 2;
    return put(tip, x, y, z);
  };
  if (id === 'suv') {
    const nz = noseZ + 0.03, cy = crest(noseZ + 0.2);
    box(1.0, 0.36, 0.06, black, 0, 0.78, nz); // big upright grille
    for (let i = 0; i < 7; i++) box(0.96, 0.01, 0.03, chrome, 0, 0.64 + i * 0.05, nz - 0.03);
    box(1.04, 0.4, 0.01, chrome, 0, 0.78, nz - 0.01);
    rbox(0.07, 0.07, 0.02, 0.01, chrome, 0, 0.99, nz - 0.07);
    box(1.6, 0.12, 0.06, black, 0, 0.5, nz + 0.02); // lower intake
    box(1.4, 0.05, 0.2, chrome, 0, 0.36, nz + 0.1); // skid plate
    for (const s of [-1, 1]) {
      headStrip(s * 0.74, cy - 0.12, nz + 0.1, 0.46, -s * 0.35);
      box(0.2, 0.1, 0.05, black, s * 0.78, 0.5, nz + 0.1).rotation.y = -s * 0.4; // fog / intake
      box(0.2, 0.05, 2.5, black, s * (sideX(0, 0.5) + 0.12), bottom + 0.12, 0.05); // running boards
    }
    tailBar(1.55, crest(L - 0.1) + 0.02, L, 0.04);
    for (const s of [-1, 1]) {
      const tl = new THREE.Group(); tl.position.set(s * 0.72, crest(L - 0.15) - 0.1, L - 0.03); tl.rotation.y = s * 0.2; car.add(tl);
      rbox(0.18, 0.5, 0.06, 0.02, mats.tail, 0, 0, 0, tl);
      tipAt(s * 0.5, 0.36, L - 0.05);
    }
    rbox(1.5, 0.04, 0.3, 0.015, paint, 0, roofTop + 0.02, L - 0.55, show).rotation.x = 0.1; // roof spoiler
    box(1.8, 0.1, 0.16, black, 0, 0.45, L - 0.1); // rear apron
  } else if (id === 'roadster') {
    const nz = noseZ + 0.03;
    box(1.1, 0.14, 0.05, black, 0, 0.36, nz - 0.01); // wide low mouth
    for (let i = 0; i < 4; i++) box(1.05, 0.006, 0.02, chrome, 0, 0.32 + i * 0.03, nz - 0.03);
    rbox(0.07, 0.07, 0.02, 0.01, chrome, 0, 0.5, nz - 0.04);
    box(1.5, 0.02, 0.18, black, 0, 0.2, nz + 0.13); // splitter
    for (const s of [-1, 1]) {
      const hl = new THREE.Group(); hl.position.set(s * 0.62, crest(noseZ + 0.35) - 0.03, noseZ + 0.38); hl.rotation.y = -s * 0.3; car.add(hl);
      put(mesh(new THREE.CylinderGeometry(0.115, 0.125, 0.07, 24).rotateX(Math.PI / 2), chrome), 0, 0, 0, hl);
      const lens = mesh(new THREE.CircleGeometry(0.095, 24), mats.head); put(lens, 0, 0, -0.04, hl); lens.rotation.y = Math.PI;
      box(0.25, 0.04, 0.05, black, s * 0.76, 0.34, nz + 0.08).rotation.y = -s * 0.5; // air intakes
    }
    // rear: twin round lamps, deck lip, exhaust
    for (const s of [-1, 1]) {
      const tl = new THREE.Group(); tl.position.set(s * 0.6, crest(L - 0.2) - 0.04, L - 0.12); tl.rotation.y = s * 0.3; car.add(tl);
      put(mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.05, 24).rotateX(Math.PI / 2), mats.tail), 0, 0, 0, tl);
      put(mesh(new THREE.TorusGeometry(0.105, 0.012, 8, 24), chrome), 0, 0, 0, tl);
      tipAt(s * 0.3, 0.3, L - 0.02);
    }
    box(1.2, 0.08, 0.14, black, 0, 0.26, L - 0.1);
    rbox(1.3, 0.03, 0.15, 0.012, paint, 0, crest(L - 0.4) + 0.02, L - 0.4).rotation.x = 0.14;
    for (const s of [-1, 1]) { // side scoops + chrome beltline
      box(0.02, 0.1, 0.5, black, s * (sideX(-0.2, 0.55) + 0.004), 0.55, -0.15);
      box(0.012, 0.018, 1.6, chrome, s * (sideX(-0.2, crest(0) - 0.01) + 0.004), crest(0) - 0.01, -0.1);
    }
  } else {
    const nz = noseZ + 0.03;
    box(1.4, 0.05, 0.28, black, 0, 0.14, nz + 0.1); // splitter
    box(0.9, 0.12, 0.05, black, 0, 0.3, nz);
    for (const s of [-1, 1]) {
      box(0.34, 0.1, 0.06, black, s * 0.52, 0.27, nz + 0.02).rotation.y = -s * 0.2; // big front intakes
      headStrip(s * 0.62, 0.45, noseZ + 0.38, 0.48, -s * 0.55).rotation.z = s * 0.12;
      box(0.012, 0.18, 0.8, black, s * (sideX(0.2, 0.34) + 0.004), 0.34, 0.2); // door-side intake slot
      const inl = mesh(new THREE.BoxGeometry(0.05, 0.22, 0.6), black); // rear flank air intake (feeds the V10)
      inl.rotation.y = s * 0.05;
      put(inl, s * (sideX(1.45, 0.5) - 0.02), 0.5, 1.3);
      box(0.01, 0.34, 0.01, black, s * (sideX(-0.52, 0.5) + 0.004), 0.5, -0.52); // door cut line
    }
    // rear: thin full-width light bar, engine cover vents, quad exhaust, diffuser, big wing
    tailBar(1.55, crest(L - 0.12) - 0.02, L - 0.01, 0.03);
    for (let i = -3; i <= 3; i++) box(0.12, 0.012, 0.5, black, i * 0.14, crest(1.4) + 0.012, 1.55);
    for (const s of [-1, 1]) for (const k2 of [0, 1]) tipAt(s * (0.2 + k2 * 0.17), 0.36, L - 0.03, 0.055);
    box(1.5, 0.12, 0.2, black, 0, 0.24, L - 0.08);
    for (let i = -4; i <= 4; i++) box(0.012, 0.1, 0.22, matte, i * 0.16, 0.24, L - 0.06);
    const cy = crest(L - 0.3), wy = cy + 0.5;
    for (const s of [-1, 1]) {
      box(0.04, wy - cy + 0.04, 0.14, black, s * 0.55, (wy + cy) / 2, L - 0.38);
      box(0.03, 0.26, 0.5, paint, s * 0.99, wy - 0.02, L - 0.38); // end plates
    }
    rbox(2.0, 0.035, 0.46, 0.012, black, 0, wy, L - 0.38).rotation.x = 0.1;
    rbox(2.0, 0.02, 0.2, 0.008, paint, 0, wy + 0.1, L - 0.26).rotation.x = 0.28;
  }

  /* ---------------------------------------------------------------- wheels */
  const WR = cfg.wheelR, k = WR / 0.34;
  const tyreGeo = new THREE.LatheGeometry(
    [[0.21, -0.125], [0.29, -0.125], [0.328, -0.108], [0.34, -0.07], [0.34, 0.07], [0.328, 0.108], [0.29, 0.125], [0.21, 0.125]].map(([r, h]) => new THREE.Vector2(r, h)), 32
  );
  tyreGeo.rotateZ(-Math.PI / 2);
  const rimBarrel = new THREE.CylinderGeometry(0.235, 0.235, 0.24, 28, 1, true).rotateZ(Math.PI / 2);
  const rimLip = new THREE.TorusGeometry(0.236, 0.011, 8, 32).rotateY(Math.PI / 2);
  const discGeo = new THREE.CylinderGeometry(0.19, 0.19, 0.026, 28).rotateZ(Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.03, 16).rotateZ(Math.PI / 2);
  const dishGeo = new THREE.CircleGeometry(0.235, 28).rotateY(Math.PI / 2);
  const nSpoke = id === 'supercar' ? 10 : id === 'suv' ? 6 : 5;
  const spokeGeo = id === 'supercar' ? new THREE.BoxGeometry(0.014, 0.2, 0.03) : new THREE.BoxGeometry(0.02, 0.2, id === 'suv' ? 0.07 : 0.05);
  const spokeMat = id === 'supercar' ? gun : chrome;
  const makeWheel = () => {
    const w = new THREE.Group();
    w.add(mesh(tyreGeo, tyre, true));
    w.add(mesh(rimBarrel, gun));
    put(mesh(rimLip, id === 'supercar' ? caliper : chrome), 0.118, 0, 0, w);
    put(mesh(discGeo, gun), 0.03, 0, 0, w);
    put(mesh(dishGeo, matte), 0.075, 0, 0, w);
    box(0.03, 0.09, 0.06, caliper, 0.04, 0.17, 0, w);
    put(mesh(hubGeo, id === 'supercar' ? caliper : chrome), 0.108, 0, 0, w);
    for (let q = 0; q < nSpoke; q++) {
      const piv = new THREE.Group();
      piv.rotation.x = (q / nSpoke) * Math.PI * 2;
      w.add(piv);
      put(mesh(spokeGeo, spokeMat), 0.1, 0.135, 0, piv);
    }
    return w;
  };
  const archGeo = new THREE.CircleGeometry(WR + 0.045, 32, -0.5, Math.PI + 1.0);
  const flareGeo = new THREE.TorusGeometry(WR + 0.048, 0.018, 8, 32, Math.PI + 1.0).rotateZ(-0.5);
  for (const s of [-1, 1])
    cfg.axleZ.forEach((z, ai) => {
      const wheel = makeWheel();
      wheel.scale.set(cfg.tyreW[ai] * (s < 0 ? -1 : 1), k, k);
      wheel.position.set(s * cfg.axleX, WR, z);
      car.add(wheel);
      const ax = s * (sideX(z, WR) + 0.004);
      const disc = mesh(archGeo, arch);
      disc.rotation.y = s * Math.PI / 2;
      put(disc, ax, WR, z);
      const flare = mesh(flareGeo, id === 'suv' ? black : paint);
      flare.rotation.y = s * Math.PI / 2;
      put(flare, ax + s * 0.003, WR, z);
    });

  /* ---------------------------------------------------------------- soft dark contact shadow */
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(cfg.shadow[0], cfg.shadow[1]), mats.shadow);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.set(0, 0.02, (L + NOSE) / 2);
  shadow.renderOrder = 4;
  shadow.name = 'contactShadow';
  car.add(shadow);

  return { group: car, roof: show };
}
