import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/**
 * Player car: a 4-door luxury sports sedan, built true-to-scale (1 unit = 1 metre).
 *   width 1.92 m (body) · length 4.58 m · height 1.34 m · wheelbase 2.80 m · tyre radius 0.34 m (contact patch at y = 0)
 * Car-local axes: x = right, y = up, the car faces -z (z = -2.29 is the nose, z = +2.29 the tail).
 *
 * The body is lofted from sculpted cross-sections (fenders, shoulder line, tumblehome greenhouse) instead of boxes.
 * Everything that would sit in front of the driver's eyes inside the cockpit camera (roof, pillars, the
 * see-through "show" interior) is collected in a group named "roof", which the engine hides in cockpit view.
 */

export const CAR_W = 1.92;
export const CAR_L = 4.58;
export const CAR_H = 1.34;
export const WHEEL_RADIUS = 0.34;

export interface CarMats {
  head: THREE.Material;
  tail: THREE.Material;
  shadow: THREE.Material;
}

export type Pt = [number, number];

/* ------------------------------------------------------------------ smooth scalar curves along z */
export function sampler(keys: number[][]) {
  const n = keys.length, m = keys[0].length - 1;
  const tan = keys.map((_, i) => {
    const a = keys[Math.max(0, i - 1)], b = keys[Math.min(n - 1, i + 1)];
    const dz = b[0] - a[0] || 1;
    return Array.from({ length: m }, (__, j) => (b[j + 1] - a[j + 1]) / dz);
  });
  return (z: number): number[] => {
    z = Math.min(keys[n - 1][0], Math.max(keys[0][0], z));
    let i = 0;
    while (i < n - 2 && z > keys[i + 1][0]) i++;
    const k0 = keys[i], k1 = keys[i + 1], h = k1[0] - k0[0] || 1, t = (z - k0[0]) / h;
    const t2 = t * t, t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
    return Array.from({ length: m }, (_, j) => h00 * k0[j + 1] + h10 * h * tan[i][j] + h01 * k1[j + 1] + h11 * h * tan[i + 1][j]);
  };
}

/* ------------------------------------------------------------------ lofting */
export interface Station { z: number; pts: Pt[] }
export function loft(st: Station[], closed: boolean, caps: boolean) {
  const n = st[0].pts.length, pos: number[] = [], idx: number[] = [];
  for (const s of st) for (const [x, y] of s.pts) pos.push(x, y, s.z);
  const segs = closed ? n : n - 1;
  for (let i = 0; i < st.length - 1; i++)
    for (let j = 0; j < segs; j++) {
      const a = i * n + j, b = i * n + ((j + 1) % n), c = (i + 1) * n + j, d = (i + 1) * n + ((j + 1) % n);
      idx.push(a, b, c, b, d, c);
    }
  if (closed && caps) {
    for (const [si, front] of [[0, true], [st.length - 1, false]] as [number, boolean][]) {
      const base = pos.length / 3, s = st[si];
      let cx = 0, cy = 0;
      for (const [x, y] of s.pts) { cx += x / n; cy += y / n; }
      pos.push(cx, cy, s.z);
      for (const [x, y] of s.pts) pos.push(x, y, s.z);
      for (let j = 0; j < n; j++) {
        const p = base + 1 + j, q = base + 1 + ((j + 1) % n);
        if (front) idx.push(base, q, p); else idx.push(base, p, q);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** half cross-section (bottom centre -> up the side -> top centre) in unit space: [x / halfWidth, (y - bottom) / height] */
export const HULL: Pt[] = [[0, 0], [0.7, 0], [0.93, 0.1], [1.0, 0.3], [0.995, 0.62], [0.94, 0.9], [0.66, 0.985], [0, 1]];
export const GLASS: Pt[] = [[0, 0], [0.92, 0], [1.0, 0.06], [0.975, 0.4], [0.87, 0.78], [0.6, 0.965], [0, 1]];

export function ringHalf(prof: Pt[], w: number, yb: number, yt: number, dip: number): Pt[] {
  const h = yt - yb, last = prof.length - 1;
  return prof.map(([fx, fy], i) => {
    let y = yb + fy * h;
    if (i === last) y -= dip; else if (i === last - 1) y -= dip * 0.55; else if (i === last - 2) y -= dip * 0.12;
    return [fx * w, y] as Pt;
  });
}
export function ring(prof: Pt[], w: number, yb: number, yt: number, dip = 0): Pt[] {
  const right = ringHalf(prof, w, yb, yt, dip);
  const left = right.slice(1, -1).reverse().map(([x, y]) => [-x, y] as Pt);
  return [...right, ...left];
}
export const zs = (a: number, b: number, step: number) => {
  const n = Math.max(2, Math.ceil((b - a) / step) + 1);
  return Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));
};

/* ------------------------------------------------------------------ body-line keys  [z, crest y, bottom y, half width, centre dip] */
const BODY = sampler([
  [-2.29, 0.5, 0.34, 0.66, 0],
  [-2.25, 0.58, 0.29, 0.79, 0],
  [-2.14, 0.66, 0.24, 0.88, 0.02],
  [-1.9, 0.71, 0.2, 0.935, 0.045],
  [-1.5, 0.77, 0.18, 0.958, 0.055],
  [-1.12, 0.79, 0.18, 0.96, 0.06],
  [-0.7, 0.84, 0.18, 0.96, 0],
  [0, 0.89, 0.18, 0.96, 0],
  [0.7, 0.93, 0.18, 0.96, 0],
  [1.2, 0.96, 0.18, 0.96, 0.02],
  [1.55, 0.975, 0.18, 0.958, 0.055],
  [1.95, 0.96, 0.2, 0.94, 0.045],
  [2.17, 0.93, 0.26, 0.89, 0.025],
  [2.25, 0.9, 0.3, 0.84, 0.01],
  [2.29, 0.86, 0.33, 0.76, 0],
]);
/** greenhouse: [z, roof/glass top y, belt y, half width] */
const GH = sampler([
  [-1.12, 0.725, 0.66, 0.84],
  [-0.9, 0.9, 0.7, 0.83],
  [-0.7, 1.075, 0.74, 0.8],
  [-0.5, 1.3, 0.8, 0.745],
  [-0.1, 1.336, 0.86, 0.725],
  [0.4, 1.34, 0.9, 0.725],
  [0.9, 1.322, 0.92, 0.72],
  [1.3, 1.25, 0.94, 0.7],
  [1.55, 1.12, 0.945, 0.69],
  [1.78, 0.945, 0.94, 0.68],
]);

/** x of the hull's outer surface at height y, car z (for placing details flush on the flank) */
function sideX(z: number, y: number) {
  const [yt, yb, w] = BODY(z);
  const f = (y - yb) / (yt - yb);
  for (let i = 0; i < HULL.length - 1; i++) {
    const [x0, y0] = HULL[i], [x1, y1] = HULL[i + 1];
    if (f >= y0 && f <= y1 && y1 > y0) return w * (x0 + ((x1 - x0) * (f - y0)) / (y1 - y0));
  }
  return w * 0.9;
}

export function buildPlayerCar(mats: CarMats) {
  const car = new THREE.Group();
  car.name = 'playerCar';
  const show = new THREE.Group(); // everything that must vanish in the cockpit camera
  show.name = 'roof';
  car.add(show);

  /* ---------------------------------------------------------------- materials */
  const paint = new THREE.MeshPhysicalMaterial({ color: 0xa8123f, metalness: 0.62, roughness: 0.3, clearcoat: 0.9, clearcoatRoughness: 0.14, envMapIntensity: 1.15 });
  const black = new THREE.MeshStandardMaterial({ color: 0x07080b, roughness: 0.35, metalness: 0.4 });
  const matte = new THREE.MeshStandardMaterial({ color: 0x0a0b0e, roughness: 0.85, metalness: 0.1 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xdfe5ec, roughness: 0.3, metalness: 0.55 });
  const gun = new THREE.MeshStandardMaterial({ color: 0x4a515c, roughness: 0.4, metalness: 0.5 });
  const tyre = new THREE.MeshStandardMaterial({ color: 0x0b0b0d, roughness: 0.92, metalness: 0 });
  const caliper = new THREE.MeshStandardMaterial({ color: 0xc8102e, roughness: 0.4, metalness: 0.4 });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x0c141f, roughness: 0.06, metalness: 0.7, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.FrontSide,
  });
  const mirrorGlass = new THREE.MeshStandardMaterial({ color: 0x0b1118, roughness: 0.05, metalness: 1 });
  const showDark = new THREE.MeshBasicMaterial({ color: 0x05070a, side: THREE.BackSide });
  const showSeat = new THREE.MeshStandardMaterial({ color: 0x0e1014, roughness: 0.9 });
  const arch = new THREE.MeshBasicMaterial({ color: 0x030304, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  const lensDark = new THREE.MeshStandardMaterial({ color: 0x0a0d12, roughness: 0.1, metalness: 0.8 });

  const put = <T extends THREE.Object3D>(o: T, x: number, y: number, z: number, parent: THREE.Object3D = car) => { o.position.set(x, y, z); parent.add(o); return o; };
  const mesh = (geo: THREE.BufferGeometry, m: THREE.Material, cast = false) => { const o = new THREE.Mesh(geo, m); o.castShadow = cast; return o; };
  const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number, parent?: THREE.Object3D) => put(mesh(new THREE.BoxGeometry(w, h, d), m), x, y, z, parent);
  const rbox = (w: number, h: number, d: number, r: number, m: THREE.Material, x: number, y: number, z: number, parent?: THREE.Object3D) => put(mesh(new RoundedBoxGeometry(w, h, d, 2, r), m), x, y, z, parent);
  const upV = new THREE.Vector3(0, 1, 0), dv = new THREE.Vector3();
  /** thin bar between two points (pillars) */
  const bar = (a: THREE.Vector3, b: THREE.Vector3, w: number, d: number, m: THREE.Material, parent: THREE.Object3D) => {
    dv.subVectors(b, a);
    const len = dv.length();
    const o = mesh(new THREE.BoxGeometry(w, len, d), m);
    o.position.copy(a).addScaledVector(dv, 0.5);
    o.quaternion.setFromUnitVectors(upV, dv.normalize());
    parent.add(o);
    return o;
  };

  /* ---------------------------------------------------------------- lower body: nose + fenders / doors / tail */
  const hullStations = (a: number, b: number) => zs(a, b, 0.045).map((z) => { const [yt, yb, w, dip] = BODY(z); return { z, pts: ring(HULL, w, yb, yt, dip) }; });
  const front = mesh(loft(hullStations(-2.29, -1.12), true, true), paint, true);
  const rear = mesh(loft(hullStations(1.15, 2.29), true, true), paint, true);
  car.add(front, rear);
  // door / sill sections: only the outer skin (an open cabin between them, so the cockpit view stays clear)
  const XI = 0.78;
  for (const s of [-1, 1]) {
    const st = zs(-1.12, 1.15, 0.06).map((z) => {
      const [yt, yb, w] = BODY(z);
      const half = ringHalf(HULL, w, yb, yt, 0).map(([x, y]) => [Math.max(x, XI), y] as Pt);
      const pts = s > 0 ? half : half.map(([x, y]) => [-x, y] as Pt).reverse();
      return { z, pts };
    });
    car.add(mesh(loft(st, true, false), paint, true));
  }
  // pan under the cabin + under-tray (no daylight under the car)
  box(1.6, 0.24, 2.4, matte, 0, 0.3, 0.02);
  box(1.46, 0.07, 3.7, matte, 0, 0.145, 0);

  /* ---------------------------------------------------------------- body details on the flanks */
  const shut = (z: number, y1: number, y2: number, s: number) => { // door shut-line ribbon, hugging the skin
    const pos: number[] = [], idx: number[] = [], n = 10, hw = 0.004;
    for (let i = 0; i <= n; i++) {
      const y = y1 + ((y2 - y1) * i) / n, x = s * (sideX(z, y) + 0.0025);
      pos.push(x, y, z - hw, x, y, z + hw);
      if (i < n) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    car.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x050507, side: THREE.DoubleSide })));
  };
  for (const s of [-1, 1]) {
    for (const z of [-0.5, 0.52, 1.16]) shut(z, 0.3, 0.88, s);
    for (const z of [0.0, 0.88]) rbox(0.012, 0.024, 0.15, 0.006, chrome, s * (sideX(z, 0.8) + 0.008), 0.8, z + 0.02); // door handles
    box(0.02, 0.05, 2.2, black, s * (sideX(0.05, 0.24) - 0.003), 0.235, 0.02); // sill trim
    // side mirrors (the left one is visible from the cockpit through the side window)
    const mx = s * 0.99, my = 0.965, mz = -0.62;
    const housing = mesh(new THREE.SphereGeometry(1, 20, 14), paint, true);
    housing.scale.set(0.055, 0.045, 0.1);
    put(housing, mx, my, mz);
    const mg = mesh(new THREE.PlaneGeometry(0.1, 0.075), mirrorGlass);
    mg.rotation.y = -s * 0.2;
    put(mg, mx, my, mz + 0.097);
    box(0.1, 0.02, 0.05, black, s * 0.93, 0.9, mz + 0.02);
  }

  /* ---------------------------------------------------------------- nose: grille, LED headlights, splitter */
  box(0.78, 0.15, 0.05, black, 0, 0.43, -2.275);
  for (let i = 0; i < 5; i++) box(0.74, 0.006, 0.02, chrome, 0, 0.375 + i * 0.03, -2.3);
  rbox(0.07, 0.07, 0.02, 0.01, chrome, 0, 0.46, -2.305); // badge
  box(0.045, 0.012, 0.025, black, 0, 0.46, -2.31);
  box(1.3, 0.06, 0.05, black, 0, 0.3, -2.22); // lower intake
  box(1.3, 0.02, 0.16, black, 0, 0.2, -2.1); // splitter
  for (const s of [-1, 1]) {
    box(0.22, 0.08, 0.05, black, s * 0.66, 0.31, -2.16).rotation.y = -s * 0.4; // corner intakes
    const hl = new THREE.Group();
    hl.position.set(s * 0.6, 0.6, -2.15);
    hl.rotation.y = -s * 0.5;
    car.add(hl);
    rbox(0.4, 0.062, 0.1, 0.02, lensDark, 0, 0, 0, hl); // slim housing
    box(0.36, 0.014, 0.012, mats.head, 0, 0.012, -0.05, hl); // LED daytime-running strip
    for (let i = 0; i < 3; i++) box(0.05, 0.022, 0.012, mats.head, -0.1 + i * 0.1, -0.014, -0.05, hl); // projector LEDs
    box(0.4, 0.006, 0.1, chrome, 0, 0.034, 0, hl);
  }

  /* ---------------------------------------------------------------- tail: LED taillights, lip spoiler, exhaust, diffuser */
  box(0.62, 0.022, 0.03, mats.tail, 0, 0.8, 2.292); // light bar across the boot
  for (const s of [-1, 1]) {
    const tl = new THREE.Group();
    tl.position.set(s * 0.55, 0.8, 2.25);
    tl.rotation.y = s * 0.36;
    car.add(tl);
    rbox(0.56, 0.1, 0.07, 0.025, mats.tail, 0, 0, 0, tl);
    box(0.56, 0.012, 0.072, black, 0, 0.05, 0, tl);
    // tubular exhaust tips
    const tip = mesh(new THREE.CylinderGeometry(0.046, 0.05, 0.14, 24, 1, true), chrome);
    tip.rotation.x = Math.PI / 2;
    put(tip, s * 0.55, 0.29, 2.27);
    put(mesh(new THREE.CircleGeometry(0.04, 20), new THREE.MeshBasicMaterial({ color: 0x020203 })), s * 0.55, 0.29, 2.24);
  }
  box(1.25, 0.1, 0.14, black, 0, 0.255, 2.23); // diffuser
  for (let i = -3; i <= 3; i++) box(0.012, 0.08, 0.16, matte, i * 0.16, 0.25, 2.25);
  const lip = rbox(1.38, 0.032, 0.17, 0.012, paint, 0, 0.945, 2.045);
  lip.rotation.x = 0.16; lip.castShadow = true; // subtle ducktail lip on the boot
  for (const s of [-1, 1]) rbox(0.03, 0.05, 0.17, 0.01, paint, s * 0.68, 0.94, 2.045).rotation.x = 0.16;

  /* ---------------------------------------------------------------- greenhouse: transparent glass + painted roof (+ pillars)  */
  const ghSt = zs(-1.12, 1.78, 0.06).map((z) => { const [yt, yb, w] = GH(z); return { z, pts: ring(GLASS, w, yb, yt) }; });
  const gh = mesh(loft(ghSt, true, true), glass);
  gh.renderOrder = 10;
  car.add(gh); // glass is single-sided: it is 100 % clear when seen from inside the cabin

  const roofSt = zs(-0.5, 1.3, 0.06).map((z) => {
    const [yt, yb, w] = GH(z);
    const full = ring(GLASS, w, yb, yt);
    return { z, pts: [4, 5, 6, 7, 8].map((i) => [full[i][0] * 1.012, full[i][1] + 0.004] as Pt) };
  });
  const roofMat = paint.clone(); roofMat.side = THREE.DoubleSide;
  show.add(mesh(loft(roofSt, false, false), roofMat, true));

  // A / B / C pillars as slim bars sitting on the glass edges
  for (const s of [-1, 1]) {
    bar(new THREE.Vector3(s * 0.855, 0.795, -1.09), new THREE.Vector3(s * 0.75, 1.285, -0.52), 0.05, 0.04, black, show);
    bar(new THREE.Vector3(s * 0.86, 0.93, 0.5), new THREE.Vector3(s * 0.77, 1.3, 0.47), 0.055, 0.035, black, show);
    bar(new THREE.Vector3(s * 0.7, 0.95, 1.74), new THREE.Vector3(s * 0.67, 1.24, 1.3), 0.07, 0.05, paint, show);
    bar(new THREE.Vector3(s * 0.84, 0.935, 1.56), new THREE.Vector3(s * 0.84, 0.935, -0.9), 0.012, 0.012, chrome, show); // window line
  }
  // see-through "show" interior (dark cabin, seats, wheel) for the outside cameras
  const tub = new THREE.Mesh(gh.geometry, showDark); // the greenhouse itself, shrunk, seen from the inside
  tub.scale.setScalar(0.94);
  tub.position.set(0, 1.0 * 0.06, 0.3 * 0.06);
  show.add(tub);
  box(1.5, 0.14, 0.4, showSeat, 0, 0.78, -0.7, show);
  for (const x of [-0.36, 0.36]) {
    rbox(0.5, 0.58, 0.12, 0.05, showSeat, x, 0.98, 0.5, show);
    rbox(0.5, 0.12, 0.5, 0.05, showSeat, x, 0.6, 0.15, show);
  }
  rbox(1.4, 0.55, 0.12, 0.05, showSeat, 0, 0.98, 1.25, show);
  rbox(1.4, 0.12, 0.5, 0.05, showSeat, 0, 0.6, 0.95, show);
  const swh = mesh(new THREE.TorusGeometry(0.17, 0.018, 8, 24), showSeat);
  swh.rotation.x = -0.45;
  put(swh, -0.36, 0.8, -0.38, show);

  /* ---------------------------------------------------------------- wheels (centre y = 0.34 -> tyre contact exactly at y = 0) */
  const tyreGeo = new THREE.LatheGeometry(
    [[0.21, -0.125], [0.29, -0.125], [0.328, -0.108], [0.34, -0.07], [0.34, 0.07], [0.328, 0.108], [0.29, 0.125], [0.21, 0.125]].map(([r, h]) => new THREE.Vector2(r, h)), 32
  );
  tyreGeo.rotateZ(-Math.PI / 2); // lathe axis (y) -> car x axis
  const rimBarrel = new THREE.CylinderGeometry(0.235, 0.235, 0.24, 28, 1, true).rotateZ(Math.PI / 2);
  const rimLip = new THREE.TorusGeometry(0.236, 0.011, 8, 32).rotateY(Math.PI / 2);
  const discGeo = new THREE.CylinderGeometry(0.19, 0.19, 0.026, 28).rotateZ(Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.03, 16).rotateZ(Math.PI / 2);
  const dishGeo = new THREE.CircleGeometry(0.235, 28).rotateY(Math.PI / 2);
  const spokeGeo = new THREE.BoxGeometry(0.02, 0.2, 0.05);
  const makeWheel = () => {
    const w = new THREE.Group();
    w.add(mesh(tyreGeo, tyre, true));
    w.add(mesh(rimBarrel, gun));
    put(mesh(rimLip, chrome), 0.118, 0, 0, w);
    put(mesh(discGeo, gun), 0.03, 0, 0, w);
    put(mesh(dishGeo, matte), 0.075, 0, 0, w); // dark dish behind the spokes
    box(0.03, 0.09, 0.06, caliper, 0.04, 0.17, 0, w);
    put(mesh(hubGeo, chrome), 0.108, 0, 0, w);
    for (let k = 0; k < 5; k++) {
      const piv = new THREE.Group();
      piv.rotation.x = (k / 5) * Math.PI * 2;
      w.add(piv);
      put(mesh(spokeGeo, chrome), 0.1, 0.135, 0, piv);
    }
    return w;
  };
  const AXLE_X = 0.84;
  const archGeo = new THREE.CircleGeometry(0.385, 32, -0.5, Math.PI + 1.0);
  const flareGeo = new THREE.TorusGeometry(0.388, 0.016, 8, 32, Math.PI + 1.0).rotateZ(-0.5);
  for (const s of [-1, 1])
    for (const z of [-1.4, 1.4]) {
      const wheel = makeWheel();
      wheel.position.set(s * AXLE_X, WHEEL_RADIUS, z);
      if (s < 0) wheel.scale.x = -1;
      car.add(wheel);
      // dark wheel-arch cut-out behind the tyre + painted flare lip over the top
      const ax = s * 0.964;
      const disc = mesh(archGeo, arch);
      disc.rotation.y = s * Math.PI / 2;
      put(disc, ax, WHEEL_RADIUS, z);
      const flare = mesh(flareGeo, paint);
      flare.rotation.y = s * Math.PI / 2;
      put(flare, ax + s * 0.003, WHEEL_RADIUS, z);
    }

  /* ---------------------------------------------------------------- soft dark contact shadow */
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 5.3), mats.shadow);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.set(0, 0.02, 0);
  shadow.renderOrder = 4;
  shadow.name = 'contactShadow';
  car.add(shadow);

  return car;
}
