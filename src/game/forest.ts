import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HW, BR, samples, BULB, ISLAND, terrainH, naturalH, queryRoute, farDist } from './route';
import { vnoise, fbm } from './noise';
import { makeTerrainMaterial } from './terrainMat';
import { TreeSystem, updateTrees, type TreeSpot, type Species } from './trees';
import { sweep, ribbon, mergePlain, asphaltCanvasTex, type PathPt, type Prof } from './sweep';
import { makeCanvas, mulberry32 } from './math';
import { GAPS, GAP_HALF, mtnRise, mtnWeight, dirtDist, treeBlocked, mtnRoadDist as mtnRoadDist2 } from './offroad';
import { buildOffroad } from './offroadBuild';

const ss = (a: number, b: number, v: number) => { const u = Math.min(1, Math.max(0, (v - a) / (b - a))); return u * u * (3 - 2 * u); };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export interface Forest {
  update: (lamp: number, t?: number) => void;
  treeCount: number;
}

/* ------------------------------------------------------------------ textures */
function grassTex() {
  const S = 256, c = makeCanvas(S, S), g = c.getContext('2d')!, r = mulberry32(4242);
  g.fillStyle = '#d8d8d8'; g.fillRect(0, 0, S, S);
  for (let k = 0; k < 5200; k++) {
    const v = 150 + Math.floor(r() * 105);
    g.fillStyle = `rgba(${v},${v},${v},${0.25 + r() * 0.4})`;
    g.fillRect(r() * S, r() * S, 1 + r() * 2.2, 1 + r() * 4);
  }
  for (let k = 0; k < 140; k++) { g.fillStyle = `rgba(90,90,90,${0.08 + r() * 0.12})`; g.beginPath(); g.arc(r() * S, r() * S, 2 + r() * 7, 0, 6.3); g.fill(); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
function chevronTex(dir: 1 | -1) {
  const W = 256, H = 320, c = makeCanvas(W, H), g = c.getContext('2d')!;
  g.fillStyle = '#f8f8f4'; g.fillRect(0, 0, W, H);
  g.strokeStyle = '#c8141b'; g.lineWidth = 16; g.strokeRect(10, 10, W - 20, H - 20);
  g.strokeStyle = '#d0161d'; g.lineWidth = 40; g.lineJoin = 'miter'; g.lineCap = 'butt';
  for (const off of [-42, 42]) {
    g.beginPath();
    g.moveTo(W / 2 + dir * (-34 + off) - dir * 0, 62);
    g.lineTo(W / 2 + dir * (34 + off), H / 2);
    g.lineTo(W / 2 + dir * (-34 + off), H - 62);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function signTex(w: number, h: number, bg: string, fg: string, l1: string, l2: string, sub = fg) {
  const c = makeCanvas(w, h), g = c.getContext('2d')!;
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  g.strokeStyle = fg; g.lineWidth = 10; g.strokeRect(12, 12, w - 24, h - 24);
  g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `800 ${Math.round(h * 0.29)}px Orbitron, Arial, sans-serif`; g.fillText(l1, w / 2, h * 0.38);
  g.fillStyle = sub; g.font = `700 ${Math.round(h * 0.17)}px Orbitron, Arial, sans-serif`; g.fillText(l2, w / 2, h * 0.72);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

/* ------------------------------------------------------------------ build */
export function buildForest(root: THREE.Group): Forest {
  const grp = new THREE.Group();
  root.add(grp);
  const rp: PathPt[] = samples.map((p) => ({ x: p.x, y: p.y, z: p.z, nx: p.nx, nz: p.nz }));
  const i0 = Math.round(-HW.s0 / HW.step); // sample index of s = 0 (the bridge end)
  const last = samples.length - 1;

  /* ============================ terrain: FBM-sculpted valleys + ridged crags, PBR triplanar material, baked vertex AO */
  {
    const X0 = ISLAND.xW - 80, X1 = ISLAND.xE + 62, Z0 = ISLAND.zN - 70, Z1 = ISLAND.zS + 70, CS = 5;
    const nx = Math.ceil((X1 - X0) / CS) + 1, nz = Math.ceil((Z1 - Z0) / CS) + 1, NN = nx * nz;
    const H = new Float32Array(NN);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) H[j * nx + i] = terrainH(X0 + i * CS, Z0 + j * CS);
    const hAt = (i: number, j: number) => H[Math.min(nz - 1, Math.max(0, j)) * nx + Math.min(nx - 1, Math.max(0, i))];
    const ring = (i: number, j: number, r: number) =>
      (hAt(i - r, j) + hAt(i + r, j) + hAt(i, j - r) + hAt(i, j + r) + hAt(i - r, j - r) + hAt(i + r, j + r) + hAt(i - r, j + r) + hAt(i + r, j - r)) / 8;
    const pos = new Float32Array(NN * 3), col = new Float32Array(NN * 3), uv = new Float32Array(NN * 2), nrm = new Float32Array(NN * 3), rockA = new Float32Array(NN);
    const forestFloor = new THREE.Color('#41502a'), litter = new THREE.Color('#5a4a2c'), moss = new THREE.Color('#2f5f24'), soilDamp = new THREE.Color('#2b2519'), alpine = new THREE.Color('#5d6b3d');
    const graniteA = new THREE.Color('#7b746d'), graniteB = new THREE.Color('#8f806d'), graniteD = new THREE.Color('#4f4c4a'), scree = new THREE.Color('#a69d8d');
    const sand = new THREE.Color('#cdbd96'), mud = new THREE.Color('#3b3427'), dirtCol = new THREE.Color('#6a4d33'), verge = new THREE.Color('#5c5a44');
    const rockC = new THREE.Color(), c = new THREE.Color();
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) {
        const x = X0 + i * CS, z = Z0 + j * CS, h = H[j * nx + i], k = j * nx + i;
        const hx = hAt(i + 1, j) - hAt(i - 1, j), hz = hAt(i, j + 1) - hAt(i, j - 1);
        const slope = Math.hypot(hx, hz) / (2 * CS);
        // baked ambient occlusion from two cavity scales (10 m crevices, 30 m valleys/hollows)
        const cav1 = ring(i, j, 2) - h, cav2 = ring(i, j, 6) - h;
        const ao = Math.min(1.06, Math.max(0.34, 1 - 0.075 * Math.max(cav1, 0) - 0.02 * Math.max(cav2, 0) - 0.012 * Math.min(cav1, 0)));
        const valley = Math.min(1, Math.max(0, cav2 * 0.09));
        const n1 = fbm(x / 46 + 3, z / 46 - 8, 3), n2 = vnoise(x / 9, z / 9);
        // --- biome: damp forest soil + moss in the valleys, litter on the slopes, thin alpine grass up high
        c.copy(forestFloor).multiplyScalar(0.8 + 0.5 * n2);
        c.lerp(litter, 0.65 * ss(0.45, 0.7, n1));
        c.lerp(moss, (0.3 + 0.55 * valley) * ss(0.4, 0.75, fbm(x / 22 - 5, z / 22 + 2, 2)));
        c.lerp(soilDamp, 0.75 * valley * (1 - ss(0.25, 0.5, slope)));
        c.lerp(alpine, 0.55 * ss(38, 80, h) * (1 - ss(0.35, 0.6, slope)));
        // --- stratified granite on steep faces and the high massif
        const mr = mtnWeight(x, z) > 0 ? mtnRise(x, z) : 0;
        const band = 0.5 + 0.5 * Math.sin(h * 0.85 + n1 * 7 + fbm(x / 17, z / 17, 2) * 4);
        rockC.copy(graniteD).lerp(graniteA, band).lerp(graniteB, 0.6 * ss(0.45, 0.8, n2));
        let rockW = ss(0.34, 0.62, slope);
        rockW = Math.max(rockW, 0.9 * ss(10, 30, mr) * (0.6 + 0.4 * ss(0.15, 0.4, slope)), 0.85 * ss(55, 100, h) * ss(0.18, 0.4, slope));
        c.lerp(rockC, rockW);
        c.lerp(scree, 0.4 * ss(0.26, 0.38, slope) * (1 - rockW) * ss(30, 90, h));
        // --- shoreline mud / sand
        c.lerp(mud, 0.55 * ss(-0.5, 0.5, h) * (1 - ss(1.5, 4, h)));
        const sandW = 1 - ss(0.2, 1.7, h);
        c.lerp(sand, sandW);
        let soilKeep = 1 - sandW;
        const q = queryRoute(x, z);
        if (q) { const w = 1 - ss(q.hw + 1.2, q.hw + 9, q.d); c.lerp(verge, w); soilKeep *= 1 - w; }
        // dirt trails: packed brown earth under / beside the ribbon
        const td = dirtDist(x, z);
        if (td < 12) { const w = 0.85 * (1 - ss(3.2, 8.5, td)); c.lerp(dirtCol, w); soilKeep *= 1 - w; }
        if (mtnWeight(x, z) > 0) { const rd = mtnRoadDist2(x, z); if (rd < 10) { const w = 0.5 * (1 - ss(5, 10, rd)); c.lerp(verge, w); soilKeep *= 1 - w; } }
        c.multiplyScalar(ao);
        pos[k * 3] = x; pos[k * 3 + 1] = h; pos[k * 3 + 2] = z;
        col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b;
        uv[k * 2] = x / 14; uv[k * 2 + 1] = z / 14;
        rockA[k] = rockW * soilKeep;
        const nl = 1 / Math.hypot(hx / (2 * CS), 1, hz / (2 * CS));
        nrm[k * 3] = -hx / (2 * CS) * nl; nrm[k * 3 + 1] = nl; nrm[k * 3 + 2] = -hz / (2 * CS) * nl;
      }
    const idx = new Uint32Array((nx - 1) * (nz - 1) * 6);
    let o = 0;
    for (let j = 0; j < nz - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        const a = j * nx + i, b = (j + 1) * nx + i, cc = j * nx + i + 1, d = (j + 1) * nx + i + 1;
        idx[o++] = a; idx[o++] = b; idx[o++] = cc; idx[o++] = b; idx[o++] = d; idx[o++] = cc;
      }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('aRock', new THREE.BufferAttribute(rockA, 1));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, makeTerrainMaterial(grassTex()));
    mesh.receiveShadow = true;
    grp.add(mesh);
  }

  /* ============================ the 2-lane highway: asphalt, gravel verge, lines */
  const asphaltMat = new THREE.MeshStandardMaterial({ map: asphaltCanvasTex(23), roughness: 0.93, metalness: 0.02, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const gravelMat = new THREE.MeshStandardMaterial({ color: 0x8a8272, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf4f4ef, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  const yellowMat = new THREE.MeshStandardMaterial({ color: 0xf2bf1f, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  {
    const road = new THREE.Mesh(ribbon(rp, (i) => -samples[i].hwP, (i) => samples[i].hwP, 0.02, 5, i0), asphaltMat);
    road.receiveShadow = true; grp.add(road);
    const gl = [ribbon(rp, (i) => samples[i].hwP - 0.02, (i) => samples[i].hw + 0.55, -0.005, 4, i0), ribbon(rp, (i) => -samples[i].hw - 0.55, (i) => -samples[i].hwP + 0.02, -0.005, 4, i0)];
    const gm = new THREE.Mesh(mergeGeometries(gl, false)!, gravelMat);
    gm.receiveShadow = true; grp.add(gm);
    // turnaround at the end of the road
    const disc = new THREE.CircleGeometry(BULB.r + 0.2, 40);
    disc.rotateX(-Math.PI / 2);
    const dp = disc.attributes.position, duv = disc.attributes.uv;
    for (let k = 0; k < dp.count; k++) duv.setXY(k, (dp.getX(k) + BULB.x) / 5, (dp.getZ(k) + BULB.z) / 5);
    disc.translate(BULB.x, BULB.y + 0.02, BULB.z);
    const dm = new THREE.Mesh(disc, asphaltMat); dm.receiveShadow = true; grp.add(dm);

    const YO = 0.045, W: THREE.BufferGeometry[] = [], Y: THREE.BufferGeometry[] = [];
    const edge = (i: number) => lerp(7.56, HW.lane + 0.1, ss(0, HW.taper, samples[i].s));
    Y.push(ribbon(rp, () => 0.12, () => 0.27, YO, 1, i0, last), ribbon(rp, () => -0.27, () => -0.12, YO, 1, i0, last)); // double yellow centre line
    W.push(ribbon(rp, (i) => edge(i) - 0.1, (i) => edge(i) + 0.1, YO, 1, i0, last), ribbon(rp, (i) => -edge(i) - 0.1, (i) => -edge(i) + 0.1, YO, 1, i0, last)); // solid white outer lines
    const mw = mergeGeometries(W, false)!, my = mergeGeometries(Y, false)!;
    const a = new THREE.Mesh(mw, whiteMat), b = new THREE.Mesh(my, yellowMat);
    a.receiveShadow = b.receiveShadow = true;
    grp.add(a, b);
  }

  /* ============================ steel W-beam guardrails (both sides + around the turnaround) */
  const railMat = new THREE.MeshStandardMaterial({ color: 0xc3cad1, roughness: 0.42, metalness: 0.35, side: THREE.DoubleSide });
  const postMat = new THREE.MeshStandardMaterial({ color: 0x8b6a45, roughness: 0.9 });
  {
    const front: Prof = [[0, 0.8], [0, 0.76], [-0.07, 0.72], [-0.07, 0.68], [0, 0.64], [0, 0.6], [-0.07, 0.56], [-0.07, 0.52], [0, 0.48], [0, 0.45]];
    const WB: Prof = [...front, ...front.map(([l, y]) => [l + 0.014, y] as [number, number]).reverse()];
    const rails: THREE.BufferGeometry[] = [];
    const posts: { x: number; y: number; z: number }[] = [];
    // the highway rails are cut open at the 6 trailhead gaps (12 m openings, marked by wooden posts + signs)
    const inGap = (i: number, side: number) => GAPS.some((g) => g.side === side && Math.abs(i - g.jc) < GAP_HALF);
    for (const side of [1, -1]) {
      const cuts = GAPS.filter((g) => g.side === side).map((g) => g.jc).sort((a, b) => a - b);
      let from = i0;
      for (const jc of cuts) { rails.push(sweep(rp, (i) => WB.map(([l, y]) => [side * (samples[i].hw + l), y] as [number, number]), from, jc - GAP_HALF)); from = jc + GAP_HALF; }
      rails.push(sweep(rp, (i) => WB.map(([l, y]) => [side * (samples[i].hw + l), y] as [number, number]), from, last));
    }
    for (let i = i0; i <= last; i += 1) for (const side of [1, -1]) {
      if (inGap(i, side)) continue;
      const p = samples[i], off = p.hw + 0.18;
      posts.push({ x: p.x + p.nx * side * off, y: p.y, z: p.z + p.nz * side * off });
    }
    // ring around the turnaround, leaving two mouths open: where the highway arrives and the north gate of the MOUNTAIN SWITCHBACK road
    const mouth = Math.atan2(END_DIR().z, END_DIR().x) + Math.PI; // direction from the bulb centre back to the road
    const gap = 0.5, RG = BULB.r - 0.25, TWO = Math.PI * 2;
    const total = TWO - 2 * gap, gN = 0.47;
    const thN = ((((mouth - gap) + Math.PI / 2) % TWO) + TWO) % TWO; // sweep position of the due-north point (the mountain road leaves here)
    for (const [t0, t1] of [[0, thN - gN], [thN + gN, total]]) {
      const ring: PathPt[] = [];
      const steps = Math.max(6, Math.round(((t1 - t0) / total) * 44));
      for (let k = 0; k <= steps; k++) { // decreasing angle keeps the outward normal on the "left" (positive lateral)
        const aa = mouth - gap - (t0 + (k / steps) * (t1 - t0)) + TWO;
        ring.push({ x: BULB.x + Math.cos(aa) * RG, y: BULB.y, z: BULB.z + Math.sin(aa) * RG, nx: Math.cos(aa), nz: Math.sin(aa) });
      }
      rails.push(sweep(ring, () => WB));
      ring.forEach((p, k) => { if (k % 2 === 0) posts.push({ x: p.x + p.nx * 0.18, y: p.y, z: p.z + p.nz * 0.18 }); });
    }
    const rg = mergePlain(rails);
    if (rg) { const m = new THREE.Mesh(rg, railMat); m.castShadow = true; m.frustumCulled = false; grp.add(m); }
    const post = new THREE.BoxGeometry(0.15, 1.5, 0.15);
    post.translate(0, 0.25, 0);
    const pm = new THREE.InstancedMesh(post, postMat, posts.length);
    const mt = new THREE.Matrix4();
    posts.forEach((p, k) => pm.setMatrixAt(k, mt.makeTranslation(p.x, p.y, p.z)));
    pm.frustumCulled = false;
    grp.add(pm);
  }

  /* ============================ red-and-white chevron curve signs (outside edge of every bend) */
  const chevMats = { L: new THREE.MeshStandardMaterial({ map: chevronTex(-1), roughness: 0.5, emissive: 0xffffff, emissiveIntensity: 0.1 }), R: new THREE.MeshStandardMaterial({ map: chevronTex(1), roughness: 0.5, emissive: 0xffffff, emissiveIntensity: 0.1 }) };
  chevMats.L.emissiveMap = chevMats.L.map; chevMats.R.emissiveMap = chevMats.R.map;
  {
    const panels: Record<'L' | 'R', THREE.BufferGeometry[]> = { L: [], R: [] };
    const poles: THREE.BufferGeometry[] = [];
    const PW = 1.0, PH = 1.25, CY = 1.75;
    let nextS = 0;
    for (let i = i0 + Math.round(150 / HW.step); i < last - 30; i++) {
      const p = samples[i];
      if (Math.abs(p.kappa) < 0.0032 || p.s < nextS) continue;
      nextS = p.s + 15;
      const out = p.kappa > 0 ? -1 : 1; // outside of the bend: left of a right-hander, right of a left-hander (lateral sign)
      const lat = out * (p.hw + 1.05);
      const px = p.x + p.nx * lat, pz = p.z + p.nz * lat, py = p.y - 0.3;
      poles.push(new THREE.CylinderGeometry(0.045, 0.045, 2.3, 6).translate(px, py + 1.15, pz));
      // traffic heading out (+s) sees a right-hand arrow on a right-hander; the oncoming lane sees the mirrored one
      for (const dirSign of [1, -1]) {
        const tx = p.tx * -dirSign, tz = p.tz * -dirSign; // panel faces the approaching driver
        const ox = p.nx * out, oz = p.nz * out; // outward from the road
        const ang = 0.42;
        const nxn = tx * Math.cos(ang) - ox * Math.sin(ang), nzn = tz * Math.cos(ang) - oz * Math.sin(ang);
        const yaw = Math.atan2(nxn, nzn);
        const turnRight = dirSign === 1 ? p.kappa > 0 : p.kappa < 0;
        const geo = new THREE.PlaneGeometry(PW, PH);
        geo.rotateY(yaw);
        geo.translate(px + nxn * 0.06 * (dirSign === 1 ? 1 : 1.9), py + CY, pz + nzn * 0.06 * (dirSign === 1 ? 1 : 1.9));
        panels[turnRight ? 'R' : 'L'].push(geo);
      }
    }
    const pg = mergePlain(poles);
    if (pg) { const m = new THREE.Mesh(pg, new THREE.MeshStandardMaterial({ color: 0x9aa3ad, roughness: 0.5, metalness: 0.4 })); m.frustumCulled = false; grp.add(m); }
    for (const k of ['L', 'R'] as const) {
      if (!panels[k].length) continue;
      const m = new THREE.Mesh(mergeGeometries(panels[k], false)!, chevMats[k]);
      m.frustumCulled = false; m.castShadow = true;
      grp.add(m);
    }
  }

  /* ============================ welcome + end-of-road signs */
  {
    const mkSign = (s: number, side: number, w: number, h: number, tex: THREE.Texture) => {
      const k = i0 + Math.round(s / HW.step), p = samples[k];
      const lat = side * (p.hw + 3.4), px = p.x + p.nx * lat, pz = p.z + p.nz * lat, py = p.y - 0.3;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.12 }));
      m.rotation.y = Math.atan2(-p.tx, -p.tz); // faces the traffic that is arriving
      m.position.set(px, py + 2.0 + h / 2, pz);
      grp.add(m);
      const g = [new THREE.CylinderGeometry(0.08, 0.08, 2.6 + h, 6).translate(px - p.tz * (w / 2 - 0.4), py + (2.6 + h) / 2, pz + p.tx * (w / 2 - 0.4)),
        new THREE.CylinderGeometry(0.08, 0.08, 2.6 + h, 6).translate(px + p.tz * (w / 2 - 0.4), py + (2.6 + h) / 2, pz - p.tx * (w / 2 - 0.4))];
      const pm = new THREE.Mesh(mergePlain(g)!, new THREE.MeshStandardMaterial({ color: 0x59616d, roughness: 0.6, metalness: 0.3 }));
      grp.add(pm);
    };
    mkSign(60, 1, 6.4, 2.4, signTex(1024, 384, '#0a5c2e', '#ffffff', 'MOUNTAIN FOREST HIGHWAY', 'SPEED LIMIT 90 · WATCH FOR CURVES', '#d9f99d'));
    mkSign(HW.L - 60, 1, 5.2, 2.0, signTex(1024, 400, '#f5c518', '#111111', 'END OF ROAD', 'TURN AROUND · MORE TO COME', '#111111'));
  }

  /* ============================ the forest: fractal broadleaf + mountain pines + coastal mangroves, instanced with LODs */
  const rng = mulberry32(777001);
  const spots = placeTrees(rng);
  new TreeSystem(grp, spots);

  /* ============================ dirt trails, trailheads, mountain + switchbacks, boulders and spires */
  const offroad = buildOffroad(grp);

  return {
    treeCount: spots.length,
    update(lamp: number, t = 0) {
      updateTrees(t);
      const e = 0.1 + lamp * 0.55; // retro-reflective sheeting catches the glow of the headlights / moon
      chevMats.L.emissiveIntensity = e; chevMats.R.emissiveIntensity = e;
      offroad.update(lamp);
    },
  };
}

/** tree positions + species: mangroves on the shoreline mud, broadleaf in the damp valleys, pines on the ridges / mountain; clear of asphalt + trails */
export function placeTrees(rng: () => number): TreeSpot[] {
  const spots: TreeSpot[] = [];
  const CELL = 6.4;
  for (let x = ISLAND.xW - 20; x < ISLAND.xE + 30; x += CELL)
    for (let z = ISLAND.zN - 20; z < ISLAND.zS + 20; z += CELL) {
      const tx = x + (rng() - 0.5) * CELL * 0.95, tz = z + (rng() - 0.5) * CELL * 0.95;
      const r1 = rng(), r2 = rng(), r3 = rng(), r4 = rng(), r5 = rng(), r6 = rng();
      const nh = naturalH(tx, tz);
      if (tx > BR.end + 40) continue;
      if (nh < 3.6) continue; // the tidal fringe is planted separately (mangroves, below)
      const q = queryRoute(tx, tz);
      const dRoad = q ? q.d - q.hw : farDist(tx, tz) - HW.hwRail;
      const dd = Math.min(dRoad, Math.hypot(tx - BULB.x, tz - BULB.z) - BULB.r);
      if (dd > 320) continue;
      const p = dd < 30 ? 0.88 : dd < 130 ? 0.58 : dd < 230 ? 0.38 : 0.2;
      const glade = vnoise(tx / 80 + 3, tz / 80 - 9);
      if (r1 > p * (glade < 0.2 ? 0.2 : 1)) continue;
      const rise = mtnRise(tx, tz);
      const gy = terrainH(tx, tz);
      let species: Species;
      if (rise > 3 || gy > 36) species = r6 < 0.88 ? 'pine' : 'broadleaf';
      else {
        const pat = vnoise(tx / 120 + 7, tz / 120 - 4); // pine groves vs. lush broadleaf valleys
        const bl = 0.3 + 0.5 * (1 - ss(14, 34, gy)) + 0.55 * (pat - 0.5);
        species = r6 < bl ? 'broadleaf' : 'pine';
      }
      const s = (species === 'pine' ? 0.62 : 0.66) + 0.85 * Math.pow(r2, 1.7);
      const crown = species === 'broadleaf' ? 4.6 : 3.6;
      const canopy = crown * s * (0.9 + 0.25 * r3);
      if (dd < 1.6 + canopy + 2.0) continue; // keep every branch clear of the guardrail / asphalt
      if (rise > 34 || (rise > 8 && r1 > p * (1 - ss(8, 34, rise)))) continue; // above the tree line the massif is bare rock
      if (treeBlocked(tx, tz, canopy)) continue; // dirt trails: 5 m clear of the centre-line · mountain road + turnouts
      spots.push({ x: tx, y: gy - 0.2, z: tz, s, w: 0.85 + 0.3 * r3, yaw: r4 * Math.PI * 2, tint: r5, species });
    }
  // coastal mangrove belt: dense stands on the shoreline mud (any distance from the road, but only where it can be seen)
  for (let x = ISLAND.xW - 40; x < ISLAND.xE + 40; x += 4.4)
    for (let z = ISLAND.zN - 40; z < ISLAND.zS + 40; z += 4.4) {
      const tx = x + (rng() - 0.5) * 4.2, tz = z + (rng() - 0.5) * 4.2;
      const r1 = rng(), r2 = rng(), r3 = rng(), r4 = rng(), r5 = rng();
      const nh = naturalH(tx, tz);
      if (nh < 0.2 || nh > 3.4 || tx > BR.end + 40) continue;
      if (r1 > 0.55 * (0.45 + 0.9 * vnoise(tx / 60 + 11, tz / 60 + 2))) continue; // clumped stands with open mud flats between
      const q = queryRoute(tx, tz);
      const dRoad = q ? q.d - q.hw : farDist(tx, tz) - HW.hwRail;
      const dd = Math.min(dRoad, Math.hypot(tx - BULB.x, tz - BULB.z) - BULB.r);
      if (dd > 520) continue;
      const s = 0.7 + 0.55 * r2 * r2, canopy = 3.6 * s;
      if (dd < 1.6 + canopy + 2.0) continue;
      if (treeBlocked(tx, tz, canopy)) continue;
      spots.push({ x: tx, y: terrainH(tx, tz) + 0.05, z: tz, s, w: 0.85 + 0.3 * r3, yaw: r4 * Math.PI * 2, tint: r5, species: 'mangrove' });
    }
  return spots;
}

function END_DIR() {
  const p = samples[samples.length - 1];
  return { x: p.tx, z: p.tz };
}
