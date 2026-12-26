import { makePaint } from './matte';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BR, DECK, CONN_Z, GANTRY, deckY } from './route';
import { sweep, ribbon, loft, boxAt, type PathPt, type Prof } from './sweep';
import { applyAsphalt } from './roadMat';
import { glowTex } from './shared';
import { makeCanvas } from './math';

const ss = (a: number, b: number, v: number) => { const u = Math.min(1, Math.max(0, (v - a) / (b - a))); return u * u * (3 - 2 * u); };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** plain (position + normal only, non-indexed) copy so that any set of pieces can be merged into one mesh */
const plain = (g: THREE.BufferGeometry) => {
  const n = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal') n.deleteAttribute(k);
  return n;
};
const merge = (gs: THREE.BufferGeometry[]) => {
  const m = mergeGeometries(gs.map(plain), false);
  gs.forEach((g) => g.dispose());
  return m;
};

export interface Bridge {
  update: (lamp: number, t: number) => void;
}

/** CONNECTOR HIGHWAY + APPROACH CAUSEWAY + GRAND SUSPENSION BRIDGE (x = -405 .. -1405 along z = -200). Emissive lamps only: no PointLights. */
export function buildBridge(root: THREE.Group): Bridge {
  const g = new THREE.Group();
  root.add(g);

  /* ---- materials */
  const asphalt = applyAsphalt(new THREE.MeshStandardMaterial({ polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), { mode: 'ribbon', latScale: 5, lanes: [2.0, 5.75] });
  const concrete = new THREE.MeshStandardMaterial({ color: 0xd6d0c0, roughness: 0.88, side: THREE.DoubleSide });
  const towerMat = new THREE.MeshStandardMaterial({ color: 0xeadfc6, roughness: 0.82, side: THREE.DoubleSide });
  const darkConc = new THREE.MeshStandardMaterial({ color: 0xa9a393, roughness: 0.95, side: THREE.DoubleSide });
  const steel = new THREE.MeshStandardMaterial({ color: 0x8c99a8, roughness: 0.42, metalness: 0.3 });
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x59616d, roughness: 0.6, metalness: 0.3 });
  const white = makePaint(new THREE.MeshStandardMaterial({ color: 0xd6d8dc, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
  const yellow = makePaint(new THREE.MeshStandardMaterial({ color: 0xf2bf1f, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
  const lampMat = new THREE.MeshStandardMaterial({ color: 0x2a2a2a, emissive: 0xffc46b, emissiveIntensity: 0.2 });
  const beaconMat = new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff2a1a, emissiveIntensity: 1 });

  /* ---- the straight path along the bridge axis (west = -x; "left" normal = north = -z) */
  const STEP = 5;
  const xs: number[] = [];
  for (let x = BR.x0; x >= BR.end - 0.01; x -= STEP) xs.push(x);
  const path: PathPt[] = xs.map((x) => ({ x, y: deckY(x), z: CONN_Z, nx: 0, nz: -1 }));
  const idx = (x: number) => Math.round((BR.x0 - x) / STEP);
  const i424 = idx(-425), i470 = idx(BR.groundEnd);
  const HWR = BR.hwRoad;

  /* ---- asphalt */
  {
    const m = new THREE.Mesh(ribbon(path, () => -HWR, () => HWR, 0.012, 5), asphalt);
    m.receiveShadow = true;
    g.add(m);
  }

  /* ---- road markings (real geometry): double yellow centre line, dashed lane lines, solid white edge lines */
  {
    const W: THREE.BufferGeometry[] = [], Y: THREE.BufferGeometry[] = [];
    const YO = 0.03;
    Y.push(ribbon(path, () => 0.12, () => 0.27, YO, 1, i424), ribbon(path, () => -0.27, () => -0.12, YO, 1, i424));
    W.push(ribbon(path, () => 7.46, () => 7.66, YO, 1, i424), ribbon(path, () => -7.66, () => -7.46, YO, 1, i424));
    // dashed lane lines
    const dash = (xa: number, xb: number, l0: number, l1: number) => {
      const ya = deckY(xa) + YO, yb = deckY(xb) + YO, z = CONN_Z;
      const v = [xa, ya, z - l0, xa, ya, z - l1, xb, yb, z - l1, xa, ya, z - l0, xb, yb, z - l1, xb, yb, z - l0];
      const q = new THREE.BufferGeometry();
      q.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
      q.computeVertexNormals();
      return q;
    };
    for (let x = -436; x > BR.end + 14; x -= 12) {
      W.push(dash(x, x - 3.2, 3.82, 3.98), dash(x, x - 3.2, -3.98, -3.82));
    }
    // arrows are skipped; stop bars are not needed on a one-way-in connector
    const mw = merge(W), my = merge(Y);
    if (mw) { const m = new THREE.Mesh(mw, white); m.receiveShadow = true; g.add(m); }
    if (my) { const m = new THREE.Mesh(my, yellow); m.receiveShadow = true; g.add(m); }
  }

  /* ---- concrete: side barriers (a low kerb on the sand, a full 1.05 m jersey barrier on the causeway), deck girder, columns, abutment */
  const conc: THREE.BufferGeometry[] = [];
  {
    const sc = (i: number) => 0.17 + 0.83 * ss(-440, -485, path[i].x);
    const BAR: Prof = [[0, -0.3], [0.72, -0.3], [0.72, 0], [0.56, 1.05], [0.26, 1.05], [0.12, 0.52], [0, 0.26]];
    for (const side of [1, -1])
      conc.push(sweep(path, (i) => BAR.map(([l, y]) => [side * (HWR + l), y > 0 ? y * sc(i) : y] as [number, number]), i424));
    // box girder: solid sloped causeway down to the waterline, then an open box girder on columns
    conc.push(sweep(path, (i) => {
      const x = path[i].x, y = path[i].y;
      const solid = Math.min(-1.7, -(y + 0.6));
      const bot = lerp(solid, -2.9, ss(BR.solidEnd, BR.solidEnd - 36, x));
      const w = BR.hwSlab;
      return [[-w, -0.04], [w, -0.04], [w, -1.3], [9.5, bot], [-9.5, bot], [-w, -1.3]];
    }, i470));
    // viaduct columns + hammerhead caps (between the shore and side span A)
    for (let x = -616; x >= -800; x -= 36) {
      const y = deckY(x);
      for (const l of [-6.5, 6.5]) {
        const c = new THREE.CylinderGeometry(1.5, 1.8, y - 0.1, 14); // from the sea floor (-3.8) up into the cap beam
        c.translate(x, (y - 7.7) / 2, CONN_Z + l);
        conc.push(c);
      }
      conc.push(boxAt(x, y - 3.75, CONN_Z, 4.2, 1.7, 23));
    }
    // abutment at the far end (a stout cap under the last metres of deck)
    conc.push(boxAt(BR.end + 6, DECK - 2.2, CONN_Z, 12, 3.6, 2 * BR.hwSlab - 1));
  }
  const concMesh = (() => {
    const geo = merge(conc);
    if (!geo) return null;
    const m = new THREE.Mesh(geo, concrete);
    m.castShadow = true; m.receiveShadow = true;
    g.add(m);
    return m;
  })();
  void concMesh;

  /* ---- twin cream suspension towers (each = two tapered legs, three portal beams, saddles, pile cap) */
  const TOP = BR.towerTop, CZ = BR.cableZ;
  const towerGeos: THREE.BufferGeometry[] = [], capGeos: THREE.BufferGeometry[] = [], beacons: THREE.Vector3[] = [];
  for (const tx of [BR.towerA, BR.towerB]) {
    for (const side of [-1, 1]) {
      const z = CONN_Z + side * CZ;
      towerGeos.push(loft(tx, z, [
        { y: 1.2, w: 6.4, d: 5.0 }, { y: DECK - 3, w: 5.0, d: 3.9 }, { y: DECK + 38, w: 4.1, d: 3.3 }, { y: TOP, w: 3.2, d: 2.8 },
      ]));
      towerGeos.push(boxAt(tx, TOP + 0.7, z, 3.8, 1.4, 3.4)); // saddle housing
      towerGeos.push(boxAt(tx, TOP + 1.7, z, 2.2, 0.8, 2.0));
      beacons.push(new THREE.Vector3(tx, TOP + 3.0, z));
    }
    const inner = CZ - 1.4;
    for (const [y0, hgt] of [[DECK + 21, 3.4], [DECK + 47, 3.4], [TOP - 4.2, 4.2]] as [number, number][]) {
      towerGeos.push(boxAt(tx, y0 + hgt / 2, CONN_Z, 3.0, hgt, 2 * inner + 2));
      // a little arch-like haunch under each portal beam
      towerGeos.push(boxAt(tx, y0 - 0.6, CONN_Z, 2.4, 1.2, 2 * inner - 8));
    }
    capGeos.push(boxAt(tx, -1.7, CONN_Z, 10.5, 7.0, 2 * (CZ + 4.8))); // pile cap in the water (top at y = 1.8)
  }
  {
    const gt = merge(towerGeos), gc = merge(capGeos);
    if (gt) { const m = new THREE.Mesh(gt, towerMat); m.castShadow = true; m.receiveShadow = true; g.add(m); }
    if (gc) { const m = new THREE.Mesh(gc, darkConc); m.castShadow = true; m.receiveShadow = true; g.add(m); }
    const bm = new THREE.InstancedMesh(new THREE.SphereGeometry(0.7, 10, 8), beaconMat, beacons.length);
    const mt = new THREE.Matrix4();
    beacons.forEach((p, i) => bm.setMatrixAt(i, mt.makeTranslation(p.x, p.y, p.z)));
    bm.frustumCulled = false;
    g.add(bm);
  }

  /* ---- sweeping main cables + vertical suspenders */
  const yT = TOP + 1.7, ym = DECK + 3.4, xc = (BR.towerA + BR.towerB) / 2, half = (BR.towerA - BR.towerB) / 2;
  const yAnchor = DECK + 2.6;
  const cableY = (x: number) => {
    if (x <= BR.towerA && x >= BR.towerB) return ym + (yT - ym) * Math.pow((x - xc) / half, 2);
    if (x > BR.towerA) return yAnchor + (yT - yAnchor) * Math.pow((BR.rampEnd - x) / (BR.rampEnd - BR.towerA), 1.9);
    return yAnchor + (yT - yAnchor) * Math.pow((x - BR.end) / (BR.towerB - BR.end), 1.9);
  };
  const cableXs: number[] = [];
  for (let x = BR.rampEnd; x >= BR.end + 5; x -= 10) cableXs.push(x);
  for (const x of [BR.towerA, BR.towerB, BR.end + 5]) cableXs.push(x);
  cableXs.sort((a, b) => b - a);
  const cableX = cableXs.filter((x, i) => i === 0 || Math.abs(x - cableXs[i - 1]) > 1);
  const cables: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const pts = cableX.map((x) => new THREE.Vector3(x, cableY(x), CONN_Z + side * CZ));
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    cables.push(new THREE.TubeGeometry(curve, pts.length * 3, 0.52, 8, false));
  }
  {
    const geo = merge(cables);
    if (geo) { const m = new THREE.Mesh(geo, steel); m.castShadow = true; m.frustumCulled = false; g.add(m); }
  }
  {
    const sus: { x: number; side: number }[] = [];
    const add = (x0: number, x1: number, st: number) => { for (let x = x0; x >= x1; x -= st) for (const side of [-1, 1]) sus.push({ x, side }); };
    add(BR.rampEnd - 12, BR.towerA + 12, 10);
    add(BR.towerA - 12, BR.towerB + 12, 12);
    add(BR.towerB - 12, BR.end + 14, 10);
    const geo = new THREE.CylinderGeometry(0.1, 0.1, 1, 6);
    const im = new THREE.InstancedMesh(geo, steel, sus.length);
    const mt = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
    sus.forEach((u, i) => {
      const len = cableY(u.x) - DECK - 0.1;
      im.setMatrixAt(i, mt.compose(p.set(u.x, DECK + 0.1 + len / 2, CONN_Z + u.side * CZ), q, s.set(1, len, 1)));
    });
    im.frustumCulled = false;
    g.add(im);
    // cable anchorage blocks on both ends of the cable system
    const an: THREE.BufferGeometry[] = [];
    for (const x of [BR.rampEnd, BR.end + 5]) for (const side of [-1, 1]) an.push(boxAt(x, DECK + 1.4, CONN_Z + side * CZ, 3.4, 2.8, 2.6));
    const ag = merge(an);
    if (ag) { const m = new THREE.Mesh(ag, towerMat); m.castShadow = true; g.add(m); }
  }

  /* ---- warm roadway lamps (emissive only) on both barriers + soft additive halos */
  const lampXs: number[] = [];
  for (let x = -440; x >= BR.end + 10; x -= 32) lampXs.push(x);
  const barTop = (x: number) => deckY(x) + (0.17 + 0.83 * ss(-440, -485, x)) * 1.05;
  const LAT = HWR + 0.36, ARM = 2.3, POLE = 6.2;
  const haloMat = new THREE.PointsMaterial({ map: glowTex, color: 0xffc46b, size: 6, sizeAttenuation: true, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
  {
    const n = lampXs.length * 2;
    const poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.1, 0.15, POLE, 8), poleMat, n);
    const arms = new THREE.InstancedMesh(new THREE.BoxGeometry(0.11, 0.11, ARM), poleMat, n);
    const heads = new THREE.InstancedMesh(new THREE.BoxGeometry(0.42, 0.1, 1.1), lampMat, n);
    const mt = new THREE.Matrix4();
    const halo: number[] = [];
    let k = 0;
    for (const x of lampXs)
      for (const side of [-1, 1]) {
        const by = barTop(x), z = CONN_Z - side * LAT, inw = side; // north side (side = +1 -> z smaller) arms point south (+z)
        poles.setMatrixAt(k, mt.makeTranslation(x, by + POLE / 2, z));
        arms.setMatrixAt(k, mt.makeTranslation(x, by + POLE - 0.1, z + inw * ARM / 2));
        heads.setMatrixAt(k, mt.makeTranslation(x, by + POLE - 0.2, z + inw * (ARM - 0.3)));
        halo.push(x, by + POLE - 0.5, z + inw * (ARM - 0.3));
        k++;
      }
    for (const m of [poles, arms, heads]) { m.frustumCulled = false; m.castShadow = false; g.add(m); }
    const hg = new THREE.BufferGeometry();
    hg.setAttribute('position', new THREE.Float32BufferAttribute(halo, 3));
    const pts = new THREE.Points(hg, haloMat);
    pts.frustumCulled = false;
    pts.renderOrder = 3;
    g.add(pts);
  }

  /* ---- overhead gantry sign where the connector leaves the city */
  {
    const gx = GANTRY.x, H = GANTRY.h;
    const gg: THREE.BufferGeometry[] = [];
    for (const side of [-1, 1]) gg.push(boxAt(gx, H / 2, CONN_Z + side * GANTRY.postZ, 0.7, H, 0.7));
    gg.push(boxAt(gx, H + 0.1, CONN_Z, 0.8, 0.9, 2 * GANTRY.postZ + 0.7));
    const m = new THREE.Mesh(merge(gg)!, poleMat);
    m.castShadow = true;
    g.add(m);
    const W = 2048, Hh = 300, c = makeCanvas(W, Hh), cx = c.getContext('2d')!;
    cx.fillStyle = '#0b6b3a'; cx.fillRect(0, 0, W, Hh);
    cx.strokeStyle = '#fff'; cx.lineWidth = 12; cx.strokeRect(14, 14, W - 28, Hh - 28);
    cx.fillStyle = '#fff'; cx.textBaseline = 'middle'; cx.textAlign = 'center';
    cx.font = '800 92px Orbitron, Arial, sans-serif';
    cx.fillText('SUSPENSION BRIDGE  ▸  PINE FOREST HWY', W / 2, 112);
    cx.font = '700 60px Orbitron, Arial, sans-serif';
    cx.fillStyle = '#d9f99d';
    cx.fillText('CONNECTOR HIGHWAY · 90 KM/H · 1.0 KM SPAN', W / 2, 218);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(2 * GANTRY.postZ - 1, (2 * GANTRY.postZ - 1) * (Hh / W)), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.18 }));
    sign.rotation.y = Math.PI / 2; // faces east: traffic leaving the city reads it head-on
    sign.position.set(gx + 0.45, H - 1.2, CONN_Z);
    g.add(sign);
  }

  return {
    update(lamp: number, t: number) {
      lampMat.emissiveIntensity = lamp * 4 + 0.2;
      haloMat.opacity = Math.min(1, lamp * 1.1) * 0.85;
      beaconMat.emissiveIntensity = 0.3 + 1.7 * Math.max(0, Math.sin(t * 2.4));
    },
  };
}
