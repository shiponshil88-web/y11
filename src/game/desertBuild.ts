import { applySSS, LEAF_SSS, SAND_SSS } from './sss';
import { applyAsphalt } from './roadMat';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Obstacle } from './city';
import { glowTex } from './shared';
import { makeCanvas, mulberry32, clamp } from './math';
import { fbm, vnoise } from './noise';
import { makePalms, type PalmSpot } from './palms';
import { Merge, type V3 } from './desertCamps';
import { DesertTerrain } from './desertTerrain';
import {
  DX1, DZ, PW, pwAt, MED, LANE_W, HWY_X0, PLAZA_X, PLAZA_R, REST, CAMP, zc, zcd, yRoad, hwyQ, restLocal, restWorld, sdBox,
  terrainH, pavedDist, desertGroundH, sstep, DESERT_MAP, CAMP_L, campBlocked, HUB,
} from './desertCore';

/**
 * Builds everything man-made (and the plant life) of the GULF DESERT: 4-lane highway + markings, tall amber overhead streetlamps (emissive +
 * glow-point sprites, ZERO PointLights), sand-drift shoulder barriers, reflective distance signs + gantry, the DESERT STOP fuel / rest area,
 * the main camp oasis (pond, palms) and InstancedMesh ghaf trees / desert scrub. Terrain chunks are streamed by DesertTerrain.
 */
export interface Desert {
  terrain: DesertTerrain;
  groundH: (x: number, z: number) => number | null;
  fuelBayAt: (x: number, z: number) => number;
  update: (o: { lamp: number; t: number; cx: number; cz: number; dt: number }) => void;
}

interface Frame { xs?: number; x: number; z: number; nx: number; nz: number; tx: number; tz: number; y: number; s: number }

const HW_STEP = 5;
function roadSignTex(text: string, sub: string, arrow = false) {
  const W = 512, H = 192, c = makeCanvas(W, H), g = c.getContext('2d')!;
  g.fillStyle = '#0a6a3b'; g.fillRect(0, 0, W, H);
  g.strokeStyle = '#ffffff'; g.lineWidth = 7; g.strokeRect(9, 9, W - 18, H - 18);
  g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  let fs = 74; g.font = `800 ${fs}px Orbitron, Arial, sans-serif`;
  const maxW = arrow ? 360 : 450;
  while (g.measureText(text).width > maxW && fs > 24) { fs -= 3; g.font = `800 ${fs}px Orbitron, Arial, sans-serif`; }
  const cx = arrow ? 220 : W / 2;
  g.fillText(text, cx, 82);
  g.font = '700 32px Orbitron, Arial, sans-serif'; g.fillStyle = '#ffe9a8'; g.fillText(sub, cx, 144);
  if (arrow) { g.fillStyle = '#fff'; g.beginPath(); g.moveTo(410, 96); g.lineTo(450, 96); g.lineTo(450, 66); g.lineTo(492, 100); g.lineTo(450, 134); g.lineTo(450, 104); g.lineTo(410, 104); g.closePath(); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function brandTex(text: string, sub: string, bg: string, fg: string) {
  const W = 512, H = 160, c = makeCanvas(W, H), g = c.getContext('2d')!;
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  g.strokeStyle = fg; g.lineWidth = 6; g.strokeRect(8, 8, W - 16, H - 16);
  g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = '900 66px Orbitron, Arial, sans-serif'; g.fillText(text, W / 2, 68);
  g.font = '700 28px Orbitron, Arial, sans-serif'; g.fillText(sub, W / 2, 124);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

function cylBetween(a: THREE.Vector3, b: THREE.Vector3, r: number, seg = 6): THREE.BufferGeometry {
  const len = a.distanceTo(b), g = new THREE.CylinderGeometry(r, r, len, seg);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  g.applyMatrix4(new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)));
  return g.index ? g.toNonIndexed() : g;
}

export function buildDesert(
  root: THREE.Group, obstacles: Obstacle[],
  opts: { laneMat: THREE.MeshStandardMaterial; yellowMat: THREE.MeshStandardMaterial },
): Desert {
  const group = new THREE.Group(); group.name = 'desert'; root.add(group);
  const terrain = new DesertTerrain(group);
  const rng = mulberry32(777);

  /* ------------------------------------------------------------------ highway centre-line samples */
  const F: Frame[] = [];
  // the road lies on the fringe-ring slab (y = 0.125) until the slab ends at x = 523, then follows the desert grade
  const surfY = (xs: number, afterSlab = false) => (xs <= 523 && !afterSlab ? 0.125 : yRoad(xs) + 0.015);
  {
    let s = 0, px = HWY_X0, pz = 0;
    const push = (xs: number, after = false) => {
      const ds = zcd(xs), L = Math.sqrt(1 + ds * ds), x = xs, z = zc(xs);
      if (F.length) s += Math.hypot(x - px, z - pz);
      px = x; pz = z;
      F.push({ xs, x, z, nx: -ds / L, nz: 1 / L, tx: 1 / L, tz: ds / L, y: surfY(xs, after), s });
    };
    for (let xs = HWY_X0; xs <= PLAZA_X + 0.001; xs += HW_STEP) { push(xs); if (xs === 523) push(xs, true); } // duplicated sample = the small step down off the slab
  }
  const idxOf = (xs: number) => { let lo = 0, hi = F.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (F[m].xs! <= xs) lo = m; else hi = m; } return lo; };
  const frameAt = (xs: number): Frame => {
    const i = idxOf(clamp(xs, HWY_X0, PLAZA_X - 0.01) + (xs > 523 && xs < 523.01 ? 0.01 : 0)), a = F[i], b = F[i + 1], u = clamp((xs - a.xs!) / Math.max(1e-6, b.xs! - a.xs!), 0, 1);
    const m = (p: number, q: number) => p + (q - p) * u;
    return { x: m(a.x, b.x), z: m(a.z, b.z), nx: m(a.nx, b.nx), nz: m(a.nz, b.nz), tx: m(a.tx, b.tx), tz: m(a.tz, b.tz), y: m(a.y, b.y), s: m(a.s, b.s) };
  };

  /* ------------------------------------------------------------------ asphalt + markings */
  const asphaltBase = () => new THREE.MeshStandardMaterial({ polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const roadMat = applyAsphalt(asphaltBase(), { mode: 'ribbon', latScale: 100, latOff: 0.5, lanes: [MED + LANE_W * 0.5, MED + LANE_W * 1.5] });
  const lotMat = applyAsphalt(asphaltBase(), { mode: 'plain' });
  type Lat = number | ((f: Frame) => number);
  const strip = (l0f: Lat, l1f: Lat, yOff: number, i0 = 0, i1 = F.length - 1, withUv = false): THREE.BufferGeometry => {
    const n = i1 - i0 + 1, pos = new Float32Array(n * 6), uv = new Float32Array(n * 4), idx: number[] = [];
    for (let k = 0; k < n; k++) {
      const f = F[i0 + k], l0 = typeof l0f === 'function' ? l0f(f) : l0f, l1 = typeof l1f === 'function' ? l1f(f) : l1f;
      pos.set([f.x + f.nx * l0, f.y + yOff, f.z + f.nz * l0, f.x + f.nx * l1, f.y + yOff, f.z + f.nz * l1], k * 6);
      if (withUv) uv.set([l0 / 100 + 0.5, f.s / 100, l1 / 100 + 0.5, f.s / 100], k * 4);
      if (k < n - 1) { const a = k * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } // CCW seen from above
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    return g;
  };
  {
    const m = new THREE.Mesh(strip((f) => -pwAt(f.xs!), (f) => pwAt(f.xs!), 0, 0, F.length - 1, true), roadMat);
    m.receiveShadow = true; group.add(m);
    // turn-around plaza at the end of the highway
    const zp = zc(PLAZA_X), pg = new THREE.CircleGeometry(PLAZA_R, 48); pg.rotateX(-Math.PI / 2); pg.translate(PLAZA_X, yRoad(PLAZA_X) + 0.012, zp);
    const uv = pg.getAttribute('uv') as THREE.BufferAttribute; for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.5 + (pg.getAttribute('position').getX(i) - PLAZA_X) / 100, 0.5 + (pg.getAttribute('position').getZ(i) - zp) / 100);
    const pm = new THREE.Mesh(pg, lotMat); pm.receiveShadow = true; group.add(pm);
  }
  const whiteMat = opts.laneMat.clone(), yellowMat = opts.yellowMat.clone();
  for (const m of [whiteMat, yellowMat]) { m.side = THREE.DoubleSide; m.polygonOffset = true; m.polygonOffsetFactor = -4; m.polygonOffsetUnits = -4; }
  {
    const wg: THREE.BufferGeometry[] = [], yg: THREE.BufferGeometry[] = [];
    // double yellow centre lines (painted median), solid white edge lines
    for (const sd of [-1, 1]) yg.push(strip(sd * 0.5 - 0.09, sd * 0.5 + 0.09, 0.02));
    for (const sd of [-1, 1]) wg.push(strip(sd * (MED + LANE_W * 2) - 0.1, sd * (MED + LANE_W * 2) + 0.1, 0.02));
    // outer edge of the wide paved run-off shoulder (Hajwala drift lanes) - starts once the shoulder has widened
    for (const sd of [-1, 1]) wg.push(strip((f) => sd * (pwAt(f.xs!) - 0.7) - 0.07, (f) => sd * (pwAt(f.xs!) - 0.7) + 0.07, 0.02, idxOf(600), F.length - 1));
    // dashed white lane separators (3 m dash / 9 m gap)
    const at = (s: number): Frame => { // lookup by arc length
      let lo = 0, hi = F.length - 1;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (F[mid].s <= s) lo = mid; else hi = mid; }
      const a = F[lo], b = F[hi], u = clamp((s - a.s) / Math.max(1e-6, b.s - a.s), 0, 1), m = (p: number, q: number) => p + (q - p) * u;
      return { x: m(a.x, b.x), z: m(a.z, b.z), nx: m(a.nx, b.nx), nz: m(a.nz, b.nz), tx: 0, tz: 0, y: m(a.y, b.y), s };
    };
    const dashes: number[] = [], send = F[F.length - 1].s;
    for (const sd of [-1, 1]) {
      const lat = sd * (MED + LANE_W);
      for (let s = F.find((f) => f.x >= 524)!.s; s < send - 14; s += 12) {
        const a = at(s), b = at(s + 3);
        dashes.push(a.x + a.nx * (lat - 0.075), a.y + 0.02, a.z + a.nz * (lat - 0.075), a.x + a.nx * (lat + 0.075), a.y + 0.02, a.z + a.nz * (lat + 0.075),
          b.x + b.nx * (lat + 0.075), b.y + 0.02, b.z + b.nz * (lat + 0.075), b.x + b.nx * (lat - 0.075), b.y + 0.02, b.z + b.nz * (lat - 0.075));
      }
    }
    const dg = new THREE.BufferGeometry(), nq = dashes.length / 12, di: number[] = [];
    dg.setAttribute('position', new THREE.Float32BufferAttribute(dashes, 3));
    for (let q = 0; q < nq; q++) { const a = q * 4; di.push(a, a + 1, a + 3, a + 1, a + 2, a + 3); }
    dg.setIndex(di); wg.push(dg);
    // rumble / lane-edge studs: small reflective bars on the shoulders every 6 m
    const wm = mergeGeometries(wg.map((g) => (g.index ? g.toNonIndexed() : g)).map((g) => { for (const n of Object.keys(g.attributes)) if (n !== 'position') g.deleteAttribute(n); return g; }), false)!;
    const ym = mergeGeometries(yg.map((g) => { const t = g.toNonIndexed(); for (const n of Object.keys(t.attributes)) if (n !== 'position') t.deleteAttribute(n); return t; }), false)!;
    wm.computeVertexNormals(); ym.computeVertexNormals();
    const wMesh = new THREE.Mesh(wm, whiteMat), yMesh = new THREE.Mesh(ym, yellowMat);
    wMesh.receiveShadow = yMesh.receiveShadow = true;
    group.add(wMesh, yMesh);
  }

  /* ------------------------------------------------------------------ tall overhead amber streetlamps */
  const LAMP_DX = 56, LAMP_X0 = 600, LAMP_N = Math.floor((PLAZA_X - 20 - LAMP_X0) / LAMP_DX);
  const lampMat = new THREE.MeshStandardMaterial({ color: 0x3a2a10, emissive: 0xffa83a, emissiveIntensity: 0.1, roughness: 0.5 });
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 0.5, metalness: 0.6 });
  const lampHeadPos: [number, number, number][] = [];
  {
    const pg: THREE.BufferGeometry[] = [], hg: THREE.BufferGeometry[] = [];
    const ng = (g: THREE.BufferGeometry) => { const t = g.index ? g.toNonIndexed() : g; for (const n of Object.keys(t.attributes)) if (n !== 'position' && n !== 'normal' && n !== 'uv') t.deleteAttribute(n); return t; };
    const pole = new THREE.CylinderGeometry(0.15, 0.26, 11, 8); pole.translate(0, 5.5, 0); pg.push(ng(pole));
    const plinth = new THREE.CylinderGeometry(0.42, 0.5, 0.55, 8); plinth.translate(0, 0.27, 0); pg.push(ng(plinth));
    pg.push(ng(cylBetween(new THREE.Vector3(0, 10.7, 0), new THREE.Vector3(-1.8, 11.45, 0), 0.12)));
    pg.push(ng(cylBetween(new THREE.Vector3(-1.8, 11.45, 0), new THREE.Vector3(-5.2, 11.5, 0), 0.1)));
    const hood = new THREE.BoxGeometry(1.9, 0.22, 0.62); hood.translate(-5.3, 11.55, 0); pg.push(ng(hood));
    const panel = new THREE.BoxGeometry(1.7, 0.06, 0.5); panel.translate(-5.3, 11.4, 0); hg.push(ng(panel));
    const poleGeo = mergeGeometries(pg, false)!, headGeo = mergeGeometries(hg, false)!;
    const count = LAMP_N * 2, poles = new THREE.InstancedMesh(poleGeo, poleMat, count), heads = new THREE.InstancedMesh(headGeo, lampMat, count);
    const pools = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: glowTex, color: 0xffa640, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }), count);
    const mt = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), pv = new THREE.Vector3(), sc = new THREE.Vector3(1, 1, 1);
    const glowPos = new Float32Array(count * 3);
    let k = 0;
    for (let i = 0; i < LAMP_N; i++)
      for (const side of [1, -1]) {
        const xs = LAMP_X0 + i * LAMP_DX, f = frameAt(xs), lat = side * (pwAt(xs) + 1.6);
        const th = Math.atan2(-f.nz, f.nx) + (side > 0 ? 0 : Math.PI);
        const px = f.x + f.nx * lat, pz = f.z + f.nz * lat, py = yRoad(xs);
        q.setFromEuler(e.set(0, th, 0));
        mt.compose(pv.set(px, py, pz), q, sc); poles.setMatrixAt(k, mt); heads.setMatrixAt(k, mt);
        const hl = side * (pwAt(xs) + 1.6 - 5.3), hx = f.x + f.nx * hl, hz = f.z + f.nz * hl;
        lampHeadPos.push([px, pz, xs]);
        glowPos.set([hx, py + 11.2, hz], k * 3);
        mt.compose(pv.set(hx, py + 0.06, hz), new THREE.Quaternion(), sc.set(30, 1, 30)); pools.setMatrixAt(k, mt); sc.set(1, 1, 1);
        k++;
      }
    for (const im of [poles, heads, pools]) { im.frustumCulled = false; im.instanceMatrix.needsUpdate = true; group.add(im); }
    poles.castShadow = true; pools.renderOrder = 2;
    const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.BufferAttribute(glowPos, 3));
    const glowMat = new THREE.PointsMaterial({ map: glowTex, color: 0xffa23a, size: 15, sizeAttenuation: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    const glow = new THREE.Points(gg, glowMat); glow.frustumCulled = false; glow.renderOrder = 5; group.add(glow);
    (lampMat.userData as { glow?: THREE.PointsMaterial; pools?: THREE.Material }).glow = glowMat;
    (lampMat.userData as { pools?: THREE.Material }).pools = pools.material as THREE.Material;
  }

  /* ------------------------------------------------------------------ circle / box statics for the collision list */
  interface Stat { cx: number; cz: number; R: number; sd: (x: number, z: number) => number }
  const statics: Stat[] = [];
  const circle = (x: number, z: number, r: number) => statics.push({ cx: x, cz: z, R: r + 8, sd: (px, pz) => Math.hypot(px - x, pz - z) - r });
  const rbox = (cx: number, cz: number, hx: number, hz: number, c: number, s: number) =>
    statics.push({ cx, cz, R: Math.hypot(hx, hz) + 8, sd: (px, pz) => { const dx = px - cx, dz = pz - cz; return sdBox(dx * c + dz * s, -dx * s + dz * c, 0, 0, hx, hz); } });

  /* ------------------------------------------------------------------ distance signs + the DESERT HIGHWAY gantry */
  const signMats: THREE.MeshStandardMaterial[] = [];
  const grayMat = new THREE.MeshStandardMaterial({ color: 0x8b9097, roughness: 0.6, metalness: 0.5 });
  const mkSign = (tex: THREE.Texture, w: number, h: number) => {
    const front = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.2, roughness: 0.45, metalness: 0.1 });
    signMats.push(front);
    return new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.14), [grayMat, grayMat, grayMat, grayMat, front, grayMat]);
  };
  {
    for (const sg of DESERT_MAP.signs) {
      const f = frameAt(sg.xs), th = Math.atan2(-f.nz, f.nx), lat = pwAt(sg.xs) + 5, bx = f.x + f.nx * lat, bz = f.z + f.nz * lat, y = yRoad(sg.xs) - 0.1;
      const g = new THREE.Group(); g.position.set(bx, y, bz); g.rotation.y = th;
      const sign = mkSign(roadSignTex(sg.text, sg.sub, sg.text === 'DESERT CAMP'), 6.4, 2.4); sign.position.set(0, 4.3, 0); sign.castShadow = true; g.add(sign);
      for (const px of [-2.4, 2.4]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 5.4, 6), grayMat); p.position.set(px, 2.7, -0.02); g.add(p); }
      group.add(g);
      for (const px of [-2.4, 2.4]) circle(bx + Math.cos(th) * px, bz - Math.sin(th) * px, 0.18);
    }
    // overhead gantry across all four lanes at the desert gate
    const xs = 640, f = frameAt(xs), th = Math.atan2(-f.nz, f.nx), g = new THREE.Group();
    g.position.set(f.x, yRoad(xs) - 0.05, f.z); g.rotation.y = th;
    const GW = pwAt(xs) + 2.2, span = GW * 2;
    for (const px of [-GW, GW]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.7, 8.6, 0.7), grayMat); p.position.set(px, 4.3, 0); p.castShadow = true; g.add(p); }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(span, 0.8, 0.9), grayMat); beam.position.set(0, 8.3, 0); g.add(beam);
    const tex1 = roadSignTex('DESERT HIGHWAY', 'GULF DESERT · DUNES · CAMP'), tex2 = roadSignTex('DUNES 2 KM', 'SAND DUNES · DESERT CAMP');
    for (const [px, tx] of [[-5.6, tex1], [5.6, tex2]] as [number, THREE.Texture][]) { const s = mkSign(tx, 9.6, 3.2); s.position.set(px, 6.5, 0.55); g.add(s); }
    group.add(g);
    for (const sd of [-1, 1]) { const lat = sd * GW; circle(f.x + f.nx * lat, f.z + f.nz * lat, 0.5); }
  }

  /* ------------------------------------------------------------------ sand-drift shoulder barriers (concrete jersey walls half-buried by drifts) */
  const BAR_WIN: [number, number][] = [[650, 900], [1060, 1320], [1700, 1980], [2300, 2520], [2570, 2900], [3000, 3190]];
  const barLat = (xs: number) => pwAt(xs) + 1.0;
  // south side (+1) stays open across the front of DUNES 4X4 RENTALS
  const barStart = (xa: number, side: number) => (side > 0 && xa === 650 ? HUB.x1 + 6 : xa);
  {
    const conc = new THREE.MeshStandardMaterial({ color: 0xd9d2c4, roughness: 0.95, flatShading: true, side: THREE.DoubleSide });
    const sandMat = new THREE.MeshStandardMaterial({ color: 0xe2a868, roughness: 1, flatShading: false, side: THREE.DoubleSide, normalMap: terrain.material.normalMap, normalScale: new THREE.Vector2(0.8, 0.8), polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    applySSS(sandMat, SAND_SSS);
    const cg: THREE.BufferGeometry[] = [], sg: THREE.BufferGeometry[] = [];
    const prof: [number, number][] = [[0.38, 0], [0.38, 0.32], [0.14, 0.86], [-0.14, 0.86], [-0.38, 0.32], [-0.38, 0]];
    const driftProf: [number, number][] = [[0.28, 0.0], [0.42, 0.55], [1.5, 0.42], [3.0, 0.16], [4.6, 0.0]];
    const sweep = (side: number, i0: number, i1: number, pr: [number, number][], mode: 'conc' | 'sand'): THREE.BufferGeometry => {
      const pos: number[] = [], uv: number[] = [];
      for (let i = i0; i < i1; i++) {
        const a = F[i], b = F[i + 1];
        for (let p = 0; p < pr.length - 1; p++) {
          const mk = (f: Frame, o: number, h: number, jit: number): V3 => {
            const lat = side * barLat(f.xs!) + side * o;
            return [f.x + f.nx * lat, f.y - 0.02 + h * jit, f.z + f.nz * lat];
          };
          const amp = (f: Frame) => (mode === 'sand' ? 0.3 + 0.9 * vnoise(f.s * 0.045, side * 3.1) : 1);
          const A = mk(a, pr[p][0], pr[p][1], amp(a)), B = mk(a, pr[p + 1][0], pr[p + 1][1], amp(a)), C = mk(b, pr[p + 1][0], pr[p + 1][1], amp(b)), D = mk(b, pr[p][0], pr[p][1], amp(b));
          pos.push(...A, ...B, ...C, ...A, ...C, ...D);
          for (const v of [A, B, C, A, C, D]) uv.push(v[0] / 8, v[2] / 8);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.computeVertexNormals();
      return g;
    };
    for (const [xa, xb] of BAR_WIN) {
      const i1 = Math.min(F.length - 1, idxOf(xb) + 1);
      for (const side of [1, -1]) {
        const i0 = idxOf(barStart(xa, side));
        cg.push(sweep(side, i0, i1, side > 0 ? prof : prof.slice().reverse(), 'conc'));
        sg.push(sweep(side, i0, i1, side > 0 ? driftProf : driftProf.map(([o, h]) => [o, h] as [number, number]), 'sand'));
      }
    }
    const mc = new THREE.Mesh(mergeGeometries(cg, false)!, conc); mc.castShadow = true; mc.receiveShadow = true; group.add(mc);
    const ms = new THREE.Mesh(mergeGeometries(sg, false)!, sandMat); ms.receiveShadow = true; group.add(ms);
    // cat-eye reflector studs on top of the barriers: amber, 12 m apart
    const refl = new THREE.MeshBasicMaterial({ color: 0xffc040 }), rg: THREE.BufferGeometry[] = [];
    for (const [xa, xb] of BAR_WIN) for (let xs = xa + 4; xs < xb; xs += 12) for (const side of [1, -1]) {
      if (xs < barStart(xa, side)) continue;
      const f = frameAt(xs), lat = side * barLat(xs);
      const b = new THREE.BoxGeometry(0.3, 0.1, 0.16); b.rotateY(Math.atan2(-f.nz, f.nx)); b.translate(f.x + f.nx * lat, f.y + 0.88, f.z + f.nz * lat); rg.push(b);
    }
    group.add(new THREE.Mesh(mergeGeometries(rg.map((g) => { const t = g.toNonIndexed(); for (const n of Object.keys(t.attributes)) if (n !== 'position') t.deleteAttribute(n); return t; }), false)!, refl));
  }
  // analytic collision for the lamp poles + barrier walls along the highway
  const lampR = 0.5;
  obstacles.push({
    minx: 520, maxx: DX1 + 80, minz: -DZ - 80, maxz: DZ + 80,
    sd: (x, z) => {
      if (x < 524) return 99;
      let d = 99;
      const q = hwyQ(x, z), al = Math.abs(q.lat);
      if (al < PW + 6 && q.xs < PLAZA_X + 5) {
        // lamp poles: nearest pair
        const k = Math.round((q.xs - LAMP_X0) / LAMP_DX);
        for (let kk = k - 1; kk <= k + 1; kk++) {
          if (kk < 0 || kk >= LAMP_N) continue;
          for (let s = 0; s < 2; s++) { const lp = lampHeadPos[kk * 2 + s]; d = Math.min(d, Math.hypot(x - lp[0], z - lp[1]) - lampR); }
        }
        // jersey barriers
        for (const [xa, xb] of BAR_WIN) {
          const dx = Math.max(barStart(xa, q.lat > 0 ? 1 : -1) - q.xs, q.xs - xb, 0);
          if (dx < 6) d = Math.min(d, Math.hypot(dx, al - barLat(q.xs)) - 0.42);
        }
      }
      for (const st of statics) {
        if (Math.abs(x - st.cx) > st.R || Math.abs(z - st.cz) > st.R) continue;
        const v = st.sd(x, z); if (v < d) d = v;
      }
      return d;
    },
  });

  /* ------------------------------------------------------------------ DESERT STOP: fuel canopy, store, shade pavilion, pylon sign (local frame: a along the highway, b to the right) */
  const stopG = new THREE.Group(); stopG.position.set(REST.x, 0, REST.z); stopG.rotation.y = REST.yaw; group.add(stopG);
  const Y = REST.y;
  const stopLight = new THREE.MeshStandardMaterial({ color: 0xfff2d0, emissive: 0xffe2a0, emissiveIntensity: 0.1, roughness: 0.4 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x1b2b36, emissive: 0xffd89a, emissiveIntensity: 0.05, roughness: 0.15, metalness: 0.4 });
  const dispMat = new THREE.MeshStandardMaterial({ color: 0x103018, emissive: 0x55ff99, emissiveIntensity: 0.4 });
  const stopMats: Record<string, THREE.Material> = {
    lot: lotMat, conc: new THREE.MeshStandardMaterial({ color: 0xcfc8ba, roughness: 0.95 }), wall: new THREE.MeshStandardMaterial({ color: 0xe6d3a6, roughness: 0.95 }),
    roof: new THREE.MeshStandardMaterial({ color: 0xf2efe8, roughness: 0.8 }), accent: new THREE.MeshStandardMaterial({ color: 0xd9822b, roughness: 0.6 }),
    metal: new THREE.MeshStandardMaterial({ color: 0x80868e, roughness: 0.45, metalness: 0.6 }), paint: whiteMat, wood: new THREE.MeshStandardMaterial({ color: 0x6a4526, roughness: 0.95 }),
    roof2: new THREE.MeshStandardMaterial({ color: 0x8a4a2a, roughness: 0.9, flatShading: true }), light: stopLight, glass: glassMat, disp: dispMat,
  };
  const sm = new Merge();
  {
    // paved lot (uv scaled so the asphalt grain stays fine)
    const lot = new THREE.PlaneGeometry(REST.a1 * 2, REST.b1 - PW); lot.rotateX(-Math.PI / 2); lot.translate(0, Y + 0.012, (PW + REST.b1) / 2);
    const lu = lot.getAttribute('uv') as THREE.BufferAttribute; for (let i = 0; i < lu.count; i++) lu.setXY(i, lu.getX(i) * 1.7, lu.getY(i) * 0.75);
    sm.add('lot', lot);
    // canopy
    sm.add('roof', new THREE.BoxGeometry(40, 0.7, 20), [-32, Y + 6.2, 31]);
    for (const [w, d, x, z] of [[40.4, 0.5, -32, 20.8], [40.4, 0.5, -32, 41.2], [0.5, 20.4, -52.2, 31], [0.5, 20.4, -11.8, 31]] as number[][]) sm.add('accent', new THREE.BoxGeometry(w, 0.9, d), [x, Y + 6.2, z]);
    for (const z of [26, 31, 36]) sm.add('light', new THREE.BoxGeometry(36, 0.05, 0.7), [-32, Y + 5.82, z]);
    for (const isl of [27, 35]) {
      sm.add('conc', new THREE.BoxGeometry(36, 0.28, 1.4), [-32, Y + 0.14, isl]);
      for (const a of [-48, -32, -16]) { sm.add('metal', new THREE.CylinderGeometry(0.38, 0.4, 5.9, 10), [a, Y + 3.1, isl]); sm.add('accent', new THREE.CylinderGeometry(0.42, 0.42, 1.2, 10), [a, Y + 0.7, isl]); }
      for (const a of [-40, -24]) {
        sm.add('metal', new THREE.BoxGeometry(0.8, 1.6, 0.5), [a, Y + 1.08, isl]);
        sm.add('disp', new THREE.BoxGeometry(0.5, 0.3, 0.06), [a, Y + 1.5, isl + 0.28]); sm.add('disp', new THREE.BoxGeometry(0.5, 0.3, 0.06), [a, Y + 1.5, isl - 0.28]);
        sm.add('accent', new THREE.BoxGeometry(0.82, 0.14, 0.52), [a, Y + 1.9, isl]);
      }
    }
    // store with porch, glass front, roof parapet
    sm.add('wall', new THREE.BoxGeometry(50, 4.8, 16), [41, Y + 2.4, 66]);
    sm.add('roof', new THREE.BoxGeometry(51, 0.4, 17), [41, Y + 5.0, 66]);
    sm.add('glass', new THREE.BoxGeometry(40, 3.0, 0.12), [41, Y + 2.0, 57.9]);
    sm.add('roof', new THREE.BoxGeometry(54, 0.3, 7), [41, Y + 3.9, 54.8]);
    for (let a = 15; a <= 67; a += 8) sm.add('wall', new THREE.CylinderGeometry(0.28, 0.3, 3.8, 8), [a, Y + 1.9, 52.6]);
    sm.add('accent', new THREE.BoxGeometry(54, 0.3, 0.3), [41, Y + 3.7, 51.4]);
    // pylon sign + roof sign are separate (textured)
    // shade pavilion with benches + water tank + lot lamps
    for (const [x, z] of [[-66, 58], [-58, 58], [-66, 66], [-58, 66]]) sm.add('wood', new THREE.CylinderGeometry(0.15, 0.17, 3.2, 6), [x, Y + 1.6, z]);
    sm.add('roof2', new THREE.ConeGeometry(7.6, 2.4, 4), [-62, Y + 4.4, 62], [0, Math.PI / 4, 0]);
    for (const z of [59.5, 64.5]) sm.add('wood', new THREE.BoxGeometry(5.4, 0.12, 0.7), [-62, Y + 0.5, z]);
    sm.add('metal', new THREE.CylinderGeometry(3.2, 3.2, 5, 14), [80, Y + 8.5, 76]);
    sm.add('metal', new THREE.ConeGeometry(3.4, 1.4, 14), [80, Y + 11.7, 76]);
    for (const [x, z] of [[-2.2, -2.2], [2.2, -2.2], [-2.2, 2.2], [2.2, 2.2]]) sm.add('metal', new THREE.CylinderGeometry(0.2, 0.2, 6, 6), [80 + x, Y + 3, 76 + z]);
    for (const a of [-70, -38, -6, 26, 58, 82]) { sm.add('metal', new THREE.CylinderGeometry(0.14, 0.2, 8, 7), [a, Y + 4, 47]); sm.add('light', new THREE.BoxGeometry(1.6, 0.14, 0.5), [a, Y + 8.05, 47.6]); }
    // parking bay paint in front of the store + pump-lane edge lines
    for (let a = 14; a <= 68; a += 3.2) sm.add('paint', new THREE.PlaneGeometry(0.12, 5.2), [a, Y + 0.03, 47], [-Math.PI / 2, 0, 0]);
    sm.add('paint', new THREE.PlaneGeometry(150, 0.14), [0, Y + 0.03, PW + 1.4], [-Math.PI / 2, 0, 0]);
  }
  sm.build(stopG, stopMats, ['roof', 'wall', 'metal', 'accent', 'roof2']);
  {
    const pyl = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.5, 15, 8), grayMat); pyl.position.set(-84, Y + 7.5, 18); stopG.add(pyl);
    const pt = brandTex('DESERT STOP', 'FUEL · FOOD · REST', '#7a2f12', '#ffe3a1');
    const pm = new THREE.MeshStandardMaterial({ map: pt, emissiveMap: pt, emissive: 0xffffff, emissiveIntensity: 0.3, roughness: 0.6 }); signMats.push(pm);
    for (const sgn of [-1, 1]) { const pl = new THREE.Mesh(new THREE.PlaneGeometry(9, 2.8), pm); pl.position.set(-84 + sgn * 0.3, Y + 15.4, 18); pl.rotation.y = sgn < 0 ? -Math.PI / 2 : Math.PI / 2; stopG.add(pl); }
    const rt = brandTex('DESERT STOP', 'EVERY MILE · EVERY NEED', '#16613d', '#ffffff');
    const rm = new THREE.MeshStandardMaterial({ map: rt, emissiveMap: rt, emissive: 0xffffff, emissiveIntensity: 0.3 }); signMats.push(rm);
    const rs = new THREE.Mesh(new THREE.PlaneGeometry(18, 2.8), rm); rs.position.set(41, Y + 6.5, 57.6); rs.rotation.y = Math.PI; stopG.add(rs);
  }
  // collision
  const rotBox = (a: number, b: number, hx: number, hz: number) => { const [wx, wz] = restWorld(a, b); rbox(wx, wz, hx, hz, REST.c, REST.s); };
  rotBox(41, 66, 25.5, 8.5);
  for (const isl of [27, 35]) { rotBox(-32, isl, 18, 0.9); }
  for (const a of [-70, -38, -6, 26, 58, 82]) { const [wx, wz] = restWorld(a, 47); circle(wx, wz, 0.3); }
  { const [wx, wz] = restWorld(-84, 18); circle(wx, wz, 0.55); const [tx, tz] = restWorld(80, 76); circle(tx, tz, 3.6); }
  const fuelBayAt = (x: number, z: number): number => {
    if (x < REST.x - 80 || x > REST.x + 40) return -1;
    const [a, b] = restLocal(x, z);
    const lanes = [23.65, 31, 38.35];
    for (let li = 0; li < 3; li++) for (let ai = 0; ai < 2; ai++) {
      const ac = ai ? -23 : -41;
      if (Math.abs(a - ac) < 6 && Math.abs(b - lanes[li]) < 2.4) return li * 2 + ai;
    }
    return -1;
  };
  // rest-stop palms
  const palmSpots: PalmSpot[] = [];
  for (const [a, b] of [[-76, 50], [-48, 52], [-20, 52], [8, 50], [72, 50], [76, 62], [-80, 70], [-50, 76], [0, 76], [-30, 66], [90, 40], [-90, 40]]) {
    const [wx, wz] = restWorld(a, b); palmSpots.push({ x: wx, z: wz, s: 0.8 + rng() * 0.35, yaw: rng() * 6.28, y: Y });
  }
  makePalms(group, palmSpots);

  /* ------------------------------------------------------------------ DESERT CAMP OASIS: pond, palms, sand around the main camp */
  {
    const water = new THREE.Mesh(new THREE.CircleGeometry(13, 40), new THREE.MeshStandardMaterial({ color: 0x2aa8b8, transparent: true, opacity: 0.9, roughness: 0.08, metalness: 0.15 }));
    applySSS(water.material as THREE.Material, { tint: 0x2fe0b8, strength: 0.7, wrap: 0.5 });
    water.rotation.x = -Math.PI / 2; water.position.set(CAMP.pond.x, CAMP.y - 0.24, CAMP.pond.z); water.renderOrder = 1; group.add(water);
    const spots: PalmSpot[] = [];
    const addPalm = (lx: number, lz: number, sc: number) => { const x = CAMP.x + lx, z = CAMP.z + lz; spots.push({ x, z, s: sc, yaw: rng() * 6.28, y: terrainH(x, z) }); };
    // pond palms (skipping anything that would stand in the camp)
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + rng() * 0.3, r = 11 + rng() * 6, x = CAMP.pond.x + Math.cos(a) * r, z = CAMP.pond.z + Math.sin(a) * r;
      if (campBlocked(x - CAMP.x, z - CAMP.z)) continue;
      spots.push({ x, z, s: 0.75 + rng() * 0.5, yaw: rng() * 6.28, y: terrainH(x, z) });
    }
    // camp palms: a loose ring at the edge of the compound + clusters near the Majlis
    for (let i = 0, n = 0; i < 160 && n < 26; i++) {
      const a = rng() * 6.283, r = 30 + rng() * 22, lx = Math.cos(a) * r, lz = Math.sin(a) * r;
      if (campBlocked(lx, lz)) continue;
      addPalm(lx, lz, 0.7 + rng() * 0.5); n++;
    }
    makePalms(group, spots);
    // collision: bonfire ring, BBQ station, Majlis back wall + poles, picnic tables, barrels, perimeter torches
    const sc = (lx: number, lz: number, r: number) => { const wx = CAMP.x + lx, wz = CAMP.z + lz; statics.push({ cx: wx, cz: wz, R: r + 8, sd: (px, pz) => Math.hypot(px - wx, pz - wz) - r }); };
    const sb = (lx: number, lz: number, hx: number, hz: number) => { const wx = CAMP.x + lx, wz = CAMP.z + lz; statics.push({ cx: wx, cz: wz, R: Math.hypot(hx, hz) + 8, sd: (px, pz) => sdBox(px, pz, wx, wz, hx, hz) }); };
    const L = CAMP_L;
    sc(L.fire.x, L.fire.z, L.fire.r);
    sb(L.bbq.x, L.bbq.z, 1.0, L.bbq.len / 2 + 0.2);
    sb(L.majlis.x, L.majlis.z + L.majlis.d / 2, L.majlis.w / 2, 0.35); // back wall
    for (let i = 0; i <= 6; i++) sc(L.majlis.x - L.majlis.w / 2 + i * (L.majlis.w / 6), L.majlis.z - L.majlis.d / 2, 0.15); // front poles
    for (const [tx, tz] of L.tables) sb(tx, tz, 1.3, 1.6);
    for (const [tx, tz] of L.torches) sc(tx, tz, 0.2);
    for (const x of [-2.6, 2.6]) sc(L.sign.x + x, L.sign.z, 0.15);
  }

  /* ------------------------------------------------------------------ vegetation: ghaf trees + desert scrub (InstancedMesh, one per 400 m cell) */
  {
    const vc = (g: THREE.BufferGeometry, r: number, gg: number, b: number) => {
      const t = g.index ? g.toNonIndexed() : g, n = t.getAttribute('position').count, c = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { const j = 0.85 + 0.3 * ((i * 7919) % 13) / 13; c[i * 3] = r * j; c[i * 3 + 1] = gg * j; c[i * 3 + 2] = b * j; }
      t.setAttribute('color', new THREE.BufferAttribute(c, 3));
      for (const nme of Object.keys(t.attributes)) if (!['position', 'normal', 'color'].includes(nme)) t.deleteAttribute(nme);
      return t;
    };
    const ghaf: THREE.BufferGeometry[] = [];
    const trunk = new THREE.CylinderGeometry(0.1, 0.22, 2.7, 6); trunk.translate(0, 1.35, 0); ghaf.push(vc(trunk, 0.2, 0.13, 0.07));
    const br = cylBetween(new THREE.Vector3(0, 1.6, 0), new THREE.Vector3(1.0, 2.9, 0.3), 0.07); ghaf.push(vc(br, 0.2, 0.13, 0.07));
    for (const [x, y, z, sx, sy, sz] of [[0, 3.2, 0, 2.5, 1.05, 2.4], [1.3, 2.8, 0.5, 1.7, 0.85, 1.6], [-1.2, 2.9, -0.7, 1.8, 0.9, 1.7]]) {
      const b = new THREE.IcosahedronGeometry(1, 0); b.scale(sx, sy, sz); b.translate(x, y, z); ghaf.push(vc(b, 0.2, 0.3, 0.11));
    }
    const scrub: THREE.BufferGeometry[] = [];
    for (const [x, y, z, s] of [[0, 0.3, 0, 0.7], [0.6, 0.22, 0.3, 0.5], [-0.5, 0.2, -0.3, 0.45]]) { const b = new THREE.IcosahedronGeometry(1, 0); b.scale(s, s * 0.62, s); b.translate(x, y, z); scrub.push(vc(b, 0.4, 0.36, 0.17)); }
    for (let i = 0; i < 5; i++) { const t = new THREE.ConeGeometry(0.1, 0.9, 4); t.translate(0, 0.45, 0); t.rotateZ((i - 2) * 0.35); t.rotateY(i * 1.3); scrub.push(vc(t, 0.62, 0.55, 0.3)); }
    const ghafGeo = mergeGeometries(ghaf, false)!, scrubGeo = mergeGeometries(scrub, false)!;
    const vmat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true });
    // ghaf crowns + desert scrub only (greenish vertex colours), not the trunks
    applySSS(vmat, { ...LEAF_SSS, strength: 0.7, mask: 'smoothstep(0.62, 0.9, diffuseColor.g / max(diffuseColor.r, 0.001))' });
    const CELL = 400, cells = new Map<string, { g: number[][]; s: number[][] }>();
    const cellOf = (x: number, z: number) => { const k = Math.floor(x / CELL) + ',' + Math.floor(z / CELL); let c = cells.get(k); if (!c) cells.set(k, (c = { g: [], s: [] })); return c; };
    const ok = (x: number, z: number, minD: number, maxSlope: number): number => {
      if (pavedDist(x, z) < minD) return -1;
      if (Math.hypot(x - CAMP.x, z - CAMP.z) < 75) return -1;
      const h = terrainH(x, z), sl = Math.max(Math.abs(terrainH(x + 2, z) - h), Math.abs(terrainH(x, z + 2) - h)) / 2;
      return sl > maxSlope ? -1 : h;
    };
    let ng = 0, ns = 0;
    for (let x = 580; x < DX1 - 10; x += 24) for (let z = -DZ + 10; z < DZ - 10; z += 24) {
      const px = x + rng() * 24, pz = z + rng() * 24, d = fbm(px * 0.004 + 9, pz * 0.004 - 3, 3), env = sstep(850, 2300, px);
      if (rng() > (d - 0.38) * 1.6 * (1 - 0.55 * env)) continue;
      const h = ok(px, pz, 18, 0.22); if (h < 0 || h > 15) continue;
      cellOf(px, pz).g.push([px, h, pz, 0.75 + rng() * 0.6, rng() * 6.28]); ng++;
    }
    for (let x = 575; x < DX1 - 10; x += 13) for (let z = -DZ + 10; z < DZ - 10; z += 13) {
      const px = x + rng() * 13, pz = z + rng() * 13, d = fbm(px * 0.006 - 5, pz * 0.006 + 8, 3);
      if (rng() > (d - 0.34) * 0.7) continue;
      const h = ok(px, pz, 7, 0.4); if (h < 0) continue;
      cellOf(px, pz).s.push([px, h, pz, 0.7 + rng() * 0.9, rng() * 6.28]); ns++;
    }
    const mt = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), pv = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
    const fill = (geo: THREE.BufferGeometry, list: number[][], cast: boolean) => {
      if (!list.length) return;
      const im = new THREE.InstancedMesh(geo, vmat, list.length);
      list.forEach((v, i) => {
        q.setFromEuler(e.set(0, v[4], 0)); sc.set(v[3], v[3] * (0.85 + (i % 5) * 0.07), v[3]);
        im.setMatrixAt(i, mt.compose(pv.set(v[0], v[1] - 0.05, v[2]), q, sc));
        col.setRGB(0.85 + 0.3 * ((i * 37) % 10) / 10, 0.9 + 0.2 * ((i * 53) % 10) / 10, 0.85 + 0.15 * ((i * 17) % 10) / 10); im.setColorAt(i, col);
      });
      im.instanceMatrix.needsUpdate = true; im.castShadow = cast; im.receiveShadow = true; im.computeBoundingSphere();
      group.add(im);
    };
    for (const c of cells.values()) { fill(ghafGeo, c.g, true); fill(scrubGeo, c.s, false); }
    void ng; void ns;
  }

  /* ------------------------------------------------------------------ per-frame */
  const lampUD = lampMat.userData as { glow?: THREE.PointsMaterial; pools?: THREE.MeshBasicMaterial };
  const update: Desert['update'] = ({ lamp, dt, cx, cz }) => {
    lampMat.emissiveIntensity = 0.12 + lamp * 4.2;
    if (lampUD.glow) lampUD.glow.opacity = lamp * 0.95;
    if (lampUD.pools) lampUD.pools.opacity = lamp * 0.5;
    for (const m of signMats) m.emissiveIntensity = 0.2 + lamp * 0.5;
    stopLight.emissiveIntensity = 0.12 + lamp * 3.2; glassMat.emissiveIntensity = 0.05 + lamp * 1.1; dispMat.emissiveIntensity = 0.5 + lamp * 1.5;
    whiteMat.color.copy(opts.laneMat.color); yellowMat.color.copy(opts.yellowMat.color);
    terrain.update(cx, cz, dt, cx > 100 ? 2 : 0); // chunks are only built once you head east
  };
  terrain.update(0, 0, 1, 0);

  return { terrain, groundH: desertGroundH, fuelBayAt, update };
}
