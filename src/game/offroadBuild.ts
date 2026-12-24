import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { samples, BULB, terrainH } from './route';
import { sweep, ribbon, mergePlain, asphaltCanvasTex, type PathPt, type Prof } from './sweep';
import { makeCanvas, mulberry32 } from './math';
import {
  DIRT_TRACKS, MTN_ROAD, PADS, GAPS, GAP_HALF, MT_HW, SUMMIT_PAD, padY, mtnRise, mtnRoadDist, sdOthers, MT,
} from './offroad';

const ss = (a: number, b: number, v: number) => { const u = Math.min(1, Math.max(0, (v - a) / (b - a))); return u * u * (3 - 2 * u); };

/* ------------------------------------------------------------------ textures */
/** packed brown earth with two tyre ruts: u = lateral / 7.2 m, so the trail centre sits on the texture seam; edges fade to forest litter */
function dirtTex() {
  const S = 256, c = makeCanvas(S, S), g = c.getContext('2d')!, img = g.createImageData(S, S), d = img.data, r = mulberry32(9917);
  const noise = new Float32Array(S * S);
  for (let i = 0; i < noise.length; i++) noise[i] = r();
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const u = x / S, lat = Math.min(u, 1 - u); // 0 centre .. 0.5 edge (fraction of 7.2 m)
      const n = noise[y * S + x], n2 = noise[((y * 7 + 13) % S) * S + ((x * 5 + 3) % S)];
      let R = 116, G = 84, B = 54;
      R += (n - 0.5) * 30; G += (n - 0.5) * 24; B += (n - 0.5) * 18;
      const streak = Math.sin(y * 0.11 + x * 0.02) * 0.5 + 0.5;
      R += (streak - 0.5) * 8; G += (streak - 0.5) * 6;
      // centre hump: a little looser, lighter gravel
      const hump = 1 - ss(0.0, 0.1, lat);
      R += hump * 16; G += hump * 14; B += hump * 11;
      // tyre ruts at +- 1.25 m
      const rut = Math.exp(-Math.pow((lat - 0.174) / 0.032, 2));
      R -= rut * 34; G -= rut * 28; B -= rut * 20;
      // pebbles
      if (n2 > 0.987) { R += 52; G += 46; B += 40; } else if (n2 < 0.012) { R -= 26; G -= 22; B -= 16; }
      // edges: needle litter + grass tufts
      const e = ss(0.34, 0.46, lat);
      R = R * (1 - e) + 58 * e; G = G * (1 - e) + 62 * e; B = B * (1 - e) + 36 * e;
      const a = 1 - ss(0.42, 0.5, lat);
      const k = (y * S + x) * 4;
      d[k] = R; d[k + 1] = G; d[k + 2] = B; d[k + 3] = Math.max(0, Math.min(255, a * 255 * (0.92 + n * 0.08)));
    }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function signTexture(l1: string, l2: string, bg: string, fg: string, w = 512, h = 192) {
  const c = makeCanvas(w, h), g = c.getContext('2d')!;
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  g.strokeStyle = fg; g.lineWidth = 8; g.strokeRect(8, 8, w - 16, h - 16);
  g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `800 ${Math.round(h * 0.34)}px Orbitron, Arial, sans-serif`; g.fillText(l1, w / 2, h * 0.38);
  g.font = `700 ${Math.round(h * 0.17)}px Orbitron, Arial, sans-serif`; g.fillText(l2, w / 2, h * 0.74);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

/** a lumpy boulder (non-indexed: flat-shaded facets) */
function rockGeometry(seed: number, tall = false) {
  const g = new THREE.IcosahedronGeometry(1, tall ? 0 : 1);
  const p = g.attributes.position, r = mulberry32(seed);
  const ph = [r() * 6, r() * 6, r() * 6];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 + 0.28 * Math.sin(x * 3.1 + ph[0]) * Math.sin(y * 2.7 + ph[1]) + 0.2 * Math.sin(z * 4.3 + ph[2] + x * 2) - (y < -0.2 ? 0.0 : 0);
    p.setXYZ(i, x * k, y * k * (tall ? 1 : 0.72), z * k);
  }
  g.computeVertexNormals();
  return g;
}
/** a jagged spire: a 5-sided cone with a leaning, kinked apex */
function spireGeometry() {
  const g = new THREE.ConeGeometry(1, 1, 5, 3, true);
  g.translate(0, 0.5, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const w = 1 + 0.35 * Math.sin(y * 9 + x * 3) + 0.2 * Math.sin(z * 7 + y * 4);
    p.setXYZ(i, x * w + y * y * 0.22, y, z * w - y * 0.1);
  }
  const ng = g.toNonIndexed();
  ng.computeVertexNormals();
  return ng;
}

export interface Offroad { update: (lamp: number) => void }

export function buildOffroad(root: THREE.Group): Offroad {
  const grp = new THREE.Group();
  root.add(grp);

  /* ============================ dirt & gravel trails: textured ribbons with tyre ruts */
  const dirtMat = new THREE.MeshStandardMaterial({
    map: dirtTex(), roughness: 1, metalness: 0, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  DIRT_TRACKS.forEach((t, k) => {
    const m = new THREE.Mesh(ribbon(t.pts as PathPt[], () => -3.6, () => 3.6, -0.15 + k * 0.006, 7.2), dirtMat);
    m.receiveShadow = true; m.renderOrder = 2 + k;
    grp.add(m);
  });

  /* ============================ mountain road: asphalt, verge, lines, guardrails */
  const asphaltMat = new THREE.MeshStandardMaterial({ map: asphaltCanvasTex(41), roughness: 0.92, metalness: 0.02, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const gravelMat = new THREE.MeshStandardMaterial({ color: 0x8c8374, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf4f4ef, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  const yellowMat = new THREE.MeshStandardMaterial({ color: 0xf2bf1f, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  const railMat = new THREE.MeshStandardMaterial({ color: 0xc3cad1, roughness: 0.42, metalness: 0.35, side: THREE.DoubleSide });
  const postMat = new THREE.MeshStandardMaterial({ color: 0x8b6a45, roughness: 0.9 });
  const road = MTN_ROAD.pts as PathPt[];
  const RY = -0.26;
  {
    const a = new THREE.Mesh(ribbon(road, () => -4.4, () => 4.4, RY, 5), asphaltMat);
    const gr = mergeGeometries([ribbon(road, () => 4.4, () => MT_HW + 0.2, RY - 0.01, 4), ribbon(road, () => -MT_HW - 0.2, () => -4.4, RY - 0.01, 4)], false)!;
    const b = new THREE.Mesh(gr, gravelMat);
    a.receiveShadow = b.receiveShadow = true;
    grp.add(a, b);
    const W = [ribbon(road, () => 4.0, () => 4.2, RY + 0.025, 1), ribbon(road, () => -4.2, () => -4.0, RY + 0.025, 1)];
    const Y = [ribbon(road, () => 0.12, () => 0.27, RY + 0.025, 1), ribbon(road, () => -0.27, () => -0.12, RY + 0.025, 1)];
    const w = new THREE.Mesh(mergeGeometries(W, false)!, whiteMat), y = new THREE.Mesh(mergeGeometries(Y, false)!, yellowMat);
    w.receiveShadow = y.receiveShadow = true;
    grp.add(w, y);
  }
  // scenic turnouts + summit lookout: paved discs that follow the road grade
  {
    const geos: THREE.BufferGeometry[] = [];
    for (const p of PADS) {
      if (!p.paved) continue;
      const g = new THREE.CircleGeometry(p.r, 44);
      g.rotateX(-Math.PI / 2);
      const pos = g.attributes.position, uv = g.attributes.uv;
      for (let i = 0; i < pos.count; i++) {
        const x = p.x + pos.getX(i), z = p.z + pos.getZ(i);
        pos.setXYZ(i, x, padY(p, x, z) - 0.2, z);
        uv.setXY(i, x / 5, z / 5);
      }
      geos.push(g);
    }
    const m = new THREE.Mesh(mergeGeometries(geos, false)!, asphaltMat);
    m.receiveShadow = true; m.renderOrder = 1;
    grp.add(m);
    // parking stall lines
    const lines: THREE.BufferGeometry[] = [];
    for (const p of PADS) {
      if (!p.paved) continue;
      const sum = new THREE.Vector2(0, 0);
      // direction away from the road = from the nearest road point to the pad centre
      let best = 1e9, bx = 0, bz = 0;
      for (const q of MTN_ROAD.pts) { const d = (q.x - p.x) ** 2 + (q.z - p.z) ** 2; if (d < best) { best = d; bx = q.x; bz = q.z; } }
      sum.set(p.x - bx, p.z - bz);
      if (sum.length() < 1) sum.set(0, -1); // the summit pad sits on the road end: stalls face north
      sum.normalize();
      const tx = -sum.y, tz = sum.x, n = p.r > 10 ? 7 : 5, sp = p.r > 10 ? 3.0 : 2.7;
      for (let i = 0; i < n; i++) {
        const o = (i - (n - 1) / 2) * sp;
        const lx = p.x + sum.x * (p.r * 0.38) + tx * o, lz = p.z + sum.y * (p.r * 0.38) + tz * o;
        const g = new THREE.BoxGeometry(0.14, 0.02, p.r * 0.5);
        g.rotateY(Math.atan2(sum.x, sum.y));
        g.translate(lx, padY(p, lx, lz) - 0.17, lz);
        lines.push(g);
      }
    }
    const lm = new THREE.Mesh(mergeGeometries(lines, false)!, whiteMat);
    lm.renderOrder = 2; grp.add(lm);
  }
  // W-beam guardrails + wooden posts along both sides of the mountain road (open at junctions, turnouts and the turnaround)
  {
    const front: Prof = [[0, 0.8], [0, 0.76], [-0.07, 0.72], [-0.07, 0.68], [0, 0.64], [0, 0.6], [-0.07, 0.56], [-0.07, 0.52], [0, 0.48], [0, 0.45]];
    const WB: Prof = [...front, ...front.map(([l, y]) => [l + 0.014, y] as [number, number]).reverse()];
    const rails: THREE.BufferGeometry[] = [];
    const posts: { x: number; y: number; z: number }[] = [];
    const n = road.length;
    for (const side of [1, -1]) {
      const open: boolean[] = road.map((p, i) => {
        if (i < 12) return true;
        const x = p.x + p.nx * side * (MT_HW + 0.2), z = p.z + p.nz * side * (MT_HW + 0.2);
        return Math.hypot(x - BULB.x, z - BULB.z) < BULB.r + 2.5 || sdOthers(x, z) < 1.2;
      });
      let i = 0;
      while (i < n - 1) {
        if (open[i] || open[i + 1]) { i++; continue; }
        let j = i;
        while (j < n - 1 && !open[j + 1]) j++;
        if (j > i) rails.push(sweep(road, () => WB.map(([l, y]) => [side * (MT_HW + 0.15 + l), y - 0.26] as [number, number]), i, j));
        i = j + 1;
      }
      for (let k = 0; k < n; k += 1) if (!open[k]) { const p = road[k]; posts.push({ x: p.x + p.nx * side * (MT_HW + 0.33), y: p.y - 0.26, z: p.z + p.nz * side * (MT_HW + 0.33) }); }
    }
    const rg = mergePlain(rails);
    if (rg) { const m = new THREE.Mesh(rg, railMat); m.castShadow = true; m.frustumCulled = false; grp.add(m); }
    const post = new THREE.BoxGeometry(0.15, 1.5, 0.15); post.translate(0, 0.25, 0);
    const pm = new THREE.InstancedMesh(post, postMat, posts.length), mt = new THREE.Matrix4();
    posts.forEach((p, k) => pm.setMatrixAt(k, mt.makeTranslation(p.x, p.y, p.z)));
    pm.frustumCulled = false; grp.add(pm);
  }

  /* ============================ trailheads: two wooden posts + a routed sign at every guardrail gap */
  {
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2a, roughness: 0.95 });
    const post = new THREE.BoxGeometry(0.3, 2.8, 0.3); post.translate(0, 1.1, 0);
    const posts = new THREE.InstancedMesh(post, woodMat, GAPS.length * 2), mt = new THREE.Matrix4();
    const texs: Record<string, THREE.Texture> = {};
    let pi = 0;
    for (const g of GAPS) {
      const tex = (texs[g.label] ??= signTexture(g.label, 'OFF-ROAD · 4X4 · DIRT TRAIL', '#4a2f17', '#f8e3b0'));
      for (const e of [-1, 1]) {
        const j = g.jc + e * GAP_HALF, p = samples[j];
        const lat = g.side * (p.hw + 0.95);
        const px = p.x + p.nx * lat, pz = p.z + p.nz * lat, py = p.y - 0.3;
        posts.setMatrixAt(pi++, mt.makeTranslation(px, py, pz));
        // plank sign facing the traffic that approaches this post
        const fx = -p.tx * e, fz = -p.tz * e;
        const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 0.64), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.12 }));
        sign.position.set(px + fx * 0.17, py + 2.05, pz + fz * 0.17);
        sign.rotation.y = Math.atan2(fx, fz);
        grp.add(sign);
        // reflector cap
        const cap = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.08, 0.36), new THREE.MeshStandardMaterial({ color: 0xf2bf1f, roughness: 0.6 }));
        cap.position.set(px, py + 2.54, pz); grp.add(cap);
      }
    }
    posts.frustumCulled = false; grp.add(posts);
  }

  /* ============================ mountain signs: entrance + summit lookout */
  {
    const mk = (x: number, y: number, z: number, yaw: number, w: number, h: number, tex: THREE.Texture) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.12 }));
      m.position.set(x, y + 2.0 + h / 2, z); m.rotation.y = yaw; grp.add(m);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 2.4 + h, 6), new THREE.MeshStandardMaterial({ color: 0x59616d, roughness: 0.6, metalness: 0.3 }));
      pole.position.set(x - Math.sin(yaw) * 0.08, y + (2.4 + h) / 2, z - Math.cos(yaw) * 0.08); grp.add(pole);
    };
    const p = MTN_ROAD.pts[Math.round(road.length * 0.06)];
    mk(p.x + p.nx * (MT_HW + 2.6), p.y - 0.3, p.z + p.nz * (MT_HW + 2.6), Math.atan2(-p.tx, -p.tz), 4.4, 1.7,
      signTexture('MOUNTAIN SWITCHBACKS', '9 HAIRPINS · SUMMIT LOOKOUT', '#0a5c2e', '#ffffff', 1024, 400));
    const s = SUMMIT_PAD;
    mk(s.x + 3, s.y - 0.3, s.z - 9.5, Math.PI, 4.4, 1.7, signTexture('SUMMIT LOOKOUT', `ELEV ${Math.round(s.y)} M · PINES · BRIDGE · CITY`, '#7a3b0e', '#fff3d1', 1024, 400));
    // picnic benches + a coin telescope on the summit
    const wood = new THREE.MeshStandardMaterial({ color: 0x7a5530, roughness: 0.9 });
    const iron = new THREE.MeshStandardMaterial({ color: 0x2d3640, roughness: 0.5, metalness: 0.6 });
    for (const dx of [-5.5, 5.5]) {
      const bx = s.x + dx, bz = s.z - 8.2, by = padY(s, bx, bz) - 0.2;
      const top = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.08, 0.5), wood); top.position.set(bx, by + 0.5, bz);
      const legs = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.5, 0.35), wood); legs.position.set(bx, by + 0.25, bz);
      grp.add(top, legs);
    }
    const tp = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 1.3, 8), iron); tp.position.set(s.x + 9.5, padY(s, s.x + 9.5, s.z) + 0.45, s.z + 1);
    const tb = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 0.7, 10), iron); tb.rotation.z = Math.PI / 2.3; tb.rotation.y = 0.5; tb.position.set(s.x + 9.5, padY(s, s.x + 9.5, s.z) + 1.15, s.z + 1);
    grp.add(tp, tb);
  }

  /* ============================ rocks: ONE InstancedMesh of boulders, ONE of craggy spires */
  {
    const rng = mulberry32(31337);
    const boulders: { x: number; z: number; s: number; sy: number; yaw: number; c: number }[] = [];
    // stone barrier around the outer edge of every turnout / lookout
    for (const p of PADS) {
      if (!p.paved) continue;
      const step = 2.3 / p.r;
      for (let a = 0; a < Math.PI * 2; a += step) {
        const x = p.x + Math.cos(a) * (p.r - 0.55), z = p.z + Math.sin(a) * (p.r - 0.55);
        if (mtnRoadDist(x, z) < MT_HW + 1.6) continue;
        boulders.push({ x, z, s: 0.5 + rng() * 0.28, sy: 0.7 + rng() * 0.3, yaw: rng() * 6.28, c: rng() });
      }
    }
    // small stones along the trail edges
    for (const t of DIRT_TRACKS)
      for (let i = 3; i < t.pts.length - 3; i += 3) {
        if (rng() > 0.55) continue;
        const p = t.pts[i], side = rng() < 0.5 ? -1 : 1, lat = side * (3.6 + rng() * 1.6);
        boulders.push({ x: p.x + p.nx * lat, z: p.z + p.nz * lat, s: 0.25 + rng() * 0.6, sy: 0.6 + rng() * 0.4, yaw: rng() * 6.28, c: rng() });
      }
    // boulders strewn across the mountain
    for (let k = 0; k < 2600 && boulders.length < 1700; k++) {
      const x = MT.cx - 150 + rng() * 300, z = -380 - rng() * 520;
      const r = mtnRise(x, z);
      if (r < 6 || mtnRoadDist(x, z) < MT_HW + 3.5) continue;
      if (PADS.some((p) => p.paved && Math.hypot(x - p.x, z - p.z) < p.r + 2.5)) continue;
      boulders.push({ x, z, s: 0.6 + Math.pow(rng(), 2.2) * 3.6, sy: 0.6 + rng() * 0.5, yaw: rng() * 6.28, c: rng() });
    }
    const geo = rockGeometry(11);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.96, metalness: 0, flatShading: true });
    const im = new THREE.InstancedMesh(geo, mat, boulders.length);
    const mt = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), pv = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
    boulders.forEach((b, i) => {
      q.setFromEuler(e.set((b.c - 0.5) * 0.5, b.yaw, (b.c * 7 % 1 - 0.5) * 0.5));
      im.setMatrixAt(i, mt.compose(pv.set(b.x, terrainH(b.x, b.z) + b.s * b.sy * 0.18, b.z), q, sc.set(b.s, b.s * b.sy, b.s * (0.8 + 0.4 * (b.c * 13 % 1)))));
      const v = 0.72 + b.c * 0.4;
      col.setRGB(0.5 * v * (1 + 0.1 * (b.c * 3 % 1)), 0.45 * v, 0.39 * v * (1 - 0.08 * (b.c * 5 % 1))); // grey-brown
      im.setColorAt(i, col);
    });
    im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false;
    grp.add(im);

    // jagged rock spires on the cliffs and crest
    const spires: { x: number; z: number; w: number; h: number; yaw: number; c: number }[] = [];
    for (let k = 0; k < 9000 && spires.length < 190; k++) {
      const x = MT.cx - 140 + rng() * 280, z = -420 - rng() * 520;
      const r = mtnRise(x, z);
      if (r < 38 || mtnRoadDist(x, z) < MT_HW + 6) continue;
      if (PADS.some((p) => p.paved && Math.hypot(x - p.x, z - p.z) < p.r + 5)) continue;
      spires.push({ x, z, w: 1.6 + rng() * 3.6, h: 6 + Math.pow(rng(), 1.5) * 20, yaw: rng() * 6.28, c: rng() });
    }
    const sg = spireGeometry();
    const sm = new THREE.InstancedMesh(sg, mat, spires.length);
    spires.forEach((s, i) => {
      q.setFromEuler(e.set((s.c - 0.5) * 0.18, s.yaw, (s.c * 9 % 1 - 0.5) * 0.18));
      sm.setMatrixAt(i, mt.compose(pv.set(s.x, terrainH(s.x, s.z) - 1.2, s.z), q, sc.set(s.w, s.h, s.w * 0.85)));
      const v = 0.7 + s.c * 0.35;
      col.setRGB(0.47 * v, 0.41 * v, 0.35 * v);
      sm.setColorAt(i, col);
    });
    sm.instanceMatrix.needsUpdate = true; if (sm.instanceColor) sm.instanceColor.needsUpdate = true;
    sm.castShadow = true; sm.receiveShadow = true; sm.frustumCulled = false;
    grp.add(sm);
  }

  return { update() { /* static scenery */ } };
}
