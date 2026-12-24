import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HW, BR, samples, BULB, ISLAND, terrainH, naturalH, queryRoute, farDist, vnoise } from './route';
import { sweep, ribbon, mergePlain, asphaltCanvasTex, type PathPt, type Prof } from './sweep';
import { makeCanvas, mulberry32 } from './math';
import { GAPS, GAP_HALF, mtnRise, mtnWeight, dirtDist, treeBlocked, mtnRoadDist as mtnRoadDist2 } from './offroad';
import { buildOffroad } from './offroadBuild';

const ss = (a: number, b: number, v: number) => { const u = Math.min(1, Math.max(0, (v - a) / (b - a))); return u * u * (3 - 2 * u); };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const GRASS = '#2d4c2b'; // the specified rolling-terrain green

export interface Forest {
  update: (lamp: number) => void;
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

/* ------------------------------------------------------------------ one layered pine (template, instanced) */
function pineGeometry(): THREE.BufferGeometry {
  const pos: number[] = [], col: number[] = [];
  const c0 = new THREE.Color(), tmp = new THREE.Color();
  const tri = (a: number[], b: number[], c: number[], ca: THREE.Color, cb: THREE.Color, cc: THREE.Color) => {
    pos.push(...a, ...b, ...c);
    col.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b);
  };
  // trunk
  const bark = new THREE.Color('#5a3d26'), bark2 = new THREE.Color('#3f2a1a');
  const TS = 5, TR0 = 0.34, TR1 = 0.2, TH = 3.2;
  for (let k = 0; k < TS; k++) {
    const a0 = (k / TS) * Math.PI * 2, a1 = ((k + 1) / TS) * Math.PI * 2;
    const b0 = [Math.cos(a0) * TR0, 0, Math.sin(a0) * TR0], b1 = [Math.cos(a1) * TR0, 0, Math.sin(a1) * TR0];
    const t0 = [Math.cos(a0) * TR1, TH, Math.sin(a0) * TR1], t1 = [Math.cos(a1) * TR1, TH, Math.sin(a1) * TR1];
    tri(b0, t0, b1, bark2, bark, bark2); tri(b1, t0, t1, bark2, bark, bark);
  }
  // four stacked, drooping skirts of needles (6-point stars: a jagged, layered silhouette)
  const LAYERS = [
    { y: 1.5, h: 4.7, r: 2.9, dark: '#173f26', light: '#2d6a37' },
    { y: 3.7, h: 4.3, r: 2.35, dark: '#1a4628', light: '#32733b' },
    { y: 5.8, h: 3.9, r: 1.8, dark: '#1d4d2b', light: '#387c3e' },
    { y: 7.7, h: 3.7, r: 1.25, dark: '#215631', light: '#408643' },
  ];
  const N = 6;
  LAYERS.forEach((L, li) => {
    const dark = new THREE.Color(L.dark), light = new THREE.Color(L.light);
    const apex = [0, L.y + L.h, 0];
    const ring: number[][] = [];
    for (let j = 0; j < N * 2; j++) {
      const a = (j / (N * 2)) * Math.PI * 2 + li * 0.35, r = j % 2 ? L.r * 0.74 : L.r;
      ring.push([Math.cos(a) * r, L.y - (j % 2 ? 0.0 : 0.35), Math.sin(a) * r]);
    }
    for (let j = 0; j < ring.length; j++) {
      const a = ring[j], b = ring[(j + 1) % ring.length];
      tmp.copy(dark).lerp(c0.copy(light), j % 2 ? 0.15 : 0.0);
      tri(a, apex, b, tmp.clone(), light, tmp.clone().lerp(dark, 0.2));
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/* ------------------------------------------------------------------ build */
export function buildForest(root: THREE.Group): Forest {
  const grp = new THREE.Group();
  root.add(grp);
  const rp: PathPt[] = samples.map((p) => ({ x: p.x, y: p.y, z: p.z, nx: p.nx, nz: p.nz }));
  const i0 = Math.round(-HW.s0 / HW.step); // sample index of s = 0 (the bridge end)
  const last = samples.length - 1;

  /* ============================ terrain: rolling green hills, levelled into the road corridor */
  {
    const X0 = ISLAND.xW - 80, X1 = ISLAND.xE + 62, Z0 = ISLAND.zN - 70, Z1 = ISLAND.zS + 70, CS = 7;
    const nx = Math.ceil((X1 - X0) / CS) + 1, nz = Math.ceil((Z1 - Z0) / CS) + 1;
    const H = new Float32Array(nx * nz);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) H[j * nx + i] = terrainH(X0 + i * CS, Z0 + j * CS);
    const pos = new Float32Array(nx * nz * 3), col = new Float32Array(nx * nz * 3), uv = new Float32Array(nx * nz * 2);
    const base = new THREE.Color(GRASS), sand = new THREE.Color('#cdbd96'), rock = new THREE.Color('#6d6e68'), meadow = new THREE.Color('#41652f');
    const cliffC = new THREE.Color(), dirtCol = new THREE.Color('#6a4d33'), rockA = new THREE.Color('#76695a'), rockB = new THREE.Color('#8c8070'), scree = new THREE.Color('#9d9484');
    const verge = new THREE.Color('#5c5a44'), needle = new THREE.Color('#25401f'), c = new THREE.Color();
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) {
        const x = X0 + i * CS, z = Z0 + j * CS, h = H[j * nx + i], k = j * nx + i;
        const hx = H[j * nx + Math.min(nx - 1, i + 1)] - H[j * nx + Math.max(0, i - 1)], hz = H[Math.min(nz - 1, j + 1) * nx + i] - H[Math.max(0, j - 1) * nx + i];
        const slope = Math.hypot(hx, hz) / (2 * CS);
        const n = vnoise(x / 38, z / 38) * 0.6 + vnoise(x / 11, z / 11) * 0.4;
        c.copy(base).multiplyScalar(0.78 + 0.5 * n);
        c.lerp(needle, 0.55 * ss(0.45, 0.75, vnoise(x / 70 + 5, z / 70 - 2))); // dark needle-litter patches under the canopy
        c.lerp(meadow, 0.5 * ss(0.62, 0.8, vnoise(x / 95 - 8, z / 95 + 3))); // brighter glades
        c.lerp(rock, ss(0.42, 0.78, slope));
        c.lerp(sand, 1 - ss(0.2, 1.7, h));
        const q = queryRoute(x, z);
        if (q) c.lerp(verge, 1 - ss(q.hw + 1.2, q.hw + 9, q.d));
        // dirt trails: packed brown earth under / beside the ribbon
        const td = dirtDist(x, z);
        if (td < 12) c.lerp(dirtCol, 0.85 * (1 - ss(3.2, 8.5, td)));
        // mountain: grey-brown cliffs, strata bands and scree on the high ground
        if (mtnWeight(x, z) > 0) {
          const r = mtnRise(x, z), strata = 0.86 + 0.14 * Math.sin(h * 0.75 + n * 5);
          const cliff = cliffC.copy(rockA).lerp(rockB, n).multiplyScalar(strata);
          c.lerp(cliff, Math.min(1, ss(3, 24, r) * 0.7 + ss(0.3, 0.62, slope) * 0.6));
          c.lerp(scree, 0.55 * ss(70, 150, h));
          const rd = mtnRoadDist2(x, z);
          if (rd < 10) c.lerp(verge, 0.5 * (1 - ss(5, 10, rd)));
        }
        pos.set([x, h, z], k * 3); col.set([c.r, c.g, c.b], k * 3); uv.set([x / 14, z / 14], k * 2);
      }
    const idx: number[] = [];
    for (let j = 0; j < nz - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        const a = j * nx + i, b = (j + 1) * nx + i, cc = j * nx + i + 1, d = (j + 1) * nx + i + 1;
        idx.push(a, b, cc, b, d, cc);
      }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, map: grassTex(), roughness: 1, metalness: 0 }));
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
    mkSign(60, 1, 6.4, 2.4, signTex(1024, 384, '#0a5c2e', '#ffffff', 'PINE FOREST HIGHWAY', 'SPEED LIMIT 90 · WATCH FOR CURVES', '#d9f99d'));
    mkSign(HW.L - 60, 1, 5.2, 2.0, signTex(1024, 400, '#f5c518', '#111111', 'END OF ROAD', 'TURN AROUND · MORE TO COME', '#111111'));
  }

  /* ============================ the pine forest: ONE InstancedMesh, thousands of varied trees, all clear of the asphalt */
  const rng = mulberry32(777001);
  const spots = placeTrees(rng);
  {
    const geo = pineGeometry();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
    const im = new THREE.InstancedMesh(geo, mat, spots.length);
    const mt = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3(), cc = new THREE.Color();
    spots.forEach((t, i) => {
      q.setFromEuler(e.set((rng() - 0.5) * 0.05, t.yaw, (rng() - 0.5) * 0.05));
      im.setMatrixAt(i, mt.compose(p.set(t.x, t.y, t.z), q, sc.set(t.s * t.w, t.s * (0.95 + 0.2 * t.tint), t.s * t.w)));
      const m = 0.78 + 0.42 * t.tint; // per-tree green variety
      cc.setRGB(m * (0.9 + 0.2 * ((t.yaw * 7.1) % 1)), m, m * (0.88 + 0.2 * ((t.yaw * 3.7) % 1)));
      im.setColorAt(i, cc);
    });
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false;
    grp.add(im);
  }

  /* ============================ dirt trails, trailheads, mountain + switchbacks, boulders and spires */
  const offroad = buildOffroad(grp);

  return {
    treeCount: spots.length,
    update(lamp: number) {
      const e = 0.1 + lamp * 0.55; // retro-reflective sheeting catches the glow of the headlights / moon
      chevMats.L.emissiveIntensity = e; chevMats.R.emissiveIntensity = e;
      offroad.update(lamp);
    },
  };
}

/** tree positions: thick right up to the verge, thinning with distance, never within canopy reach of the asphalt / guardrail */
export function placeTrees(rng: () => number) {
  const spots: { x: number; y: number; z: number; s: number; w: number; yaw: number; tint: number }[] = [];
  const CELL = 6.4;
  for (let x = ISLAND.xW - 20; x < ISLAND.xE + 30; x += CELL)
    for (let z = ISLAND.zN - 20; z < ISLAND.zS + 20; z += CELL) {
      const tx = x + (rng() - 0.5) * CELL * 0.95, tz = z + (rng() - 0.5) * CELL * 0.95;
      const r1 = rng(), r2 = rng(), r3 = rng(), r4 = rng(), r5 = rng();
      if (naturalH(tx, tz) < 1.8 || tx > BR.end + 40) continue;
      const q = queryRoute(tx, tz);
      const dRoad = q ? q.d - q.hw : farDist(tx, tz) - HW.hwRail;
      const dd = Math.min(dRoad, Math.hypot(tx - BULB.x, tz - BULB.z) - BULB.r);
      if (dd > 320) continue;
      const p = dd < 30 ? 0.88 : dd < 130 ? 0.58 : dd < 230 ? 0.38 : 0.2;
      const glade = vnoise(tx / 80 + 3, tz / 80 - 9);
      if (r1 > p * (glade < 0.2 ? 0.2 : 1)) continue;
      const s = 0.62 + 0.95 * Math.pow(r2, 1.7);
      const canopy = 2.9 * s * (0.9 + 0.25 * r3);
      if (dd < 1.6 + canopy + 2.0) continue; // keep every branch clear of the guardrail / asphalt
      const rise = mtnRise(tx, tz);
      if (rise > 34 || (rise > 8 && r1 > p * (1 - ss(8, 34, rise)))) continue; // above the tree line the massif is bare rock
      if (treeBlocked(tx, tz, canopy)) continue; // dirt trails: 5 m clear of the centre-line · mountain road + turnouts
      spots.push({ x: tx, y: terrainH(tx, tz) - 0.2, z: tz, s, w: 0.85 + 0.3 * r3, yaw: r4 * Math.PI * 2, tint: r5 });
    }
  return spots;
}

function END_DIR() {
  const p = samples[samples.length - 1];
  return { x: p.tx, z: p.tz };
}
