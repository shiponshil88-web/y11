import * as THREE from 'three';
import type { Merge as MergeT, V3 } from './desertCamps';
import { glowTex } from './shared';
import { makeCanvas, mulberry32 } from './math';
import { CAMP_L } from './desertCore';

/**
 * AL BADAYER DESERT CAMP: the large, sprawling Gulf camp compound (radius ~55 m) of the desert. Built once (merged geometry, ~25 draw calls),
 * placed by DesertCamps at CAMP (local frame: +x east, +z south, the highway lies to the north / -z).
 *  - grand black-and-red Bayt al-Sha'ar MAJLIS tent: open sides, layered Arabic carpets, masnad floor cushions, brass dallahs, lantern strings
 *  - central stone-ringed BONFIRE (tall flickering flames, sparks, smoke) + log seating circle
 *  - long stone & steel BBQ grill station (glowing coals, skewers, sizzling smoke) + picnic tables + water barrels
 *  - sandy 4x4 PARKING LOT, perimeter wooden torches, palms (placed by desertBuild), camels, gate sign
 * ZERO PointLights: fire light = emissive materials + additive glow sprites / Points.
 */
type Mats = Record<string, THREE.Material>;
export interface MainCamp { group: THREE.Group; update: (dt: number, t: number, lamp: number) => void }

/* ------------------------------------------------------------------ textures */
function roofTex() {
  const S = 256, c = makeCanvas(S, S), g = c.getContext('2d')!, r = mulberry32(5);
  g.fillStyle = '#1b1411'; g.fillRect(0, 0, S, S);
  const band = (x: number, w: number, col: string) => { g.fillStyle = col; g.fillRect(x, 0, w, S); };
  band(10, 22, '#8c1d18'); band(36, 4, '#e6d8b8'); band(44, 14, '#2a1d16');
  band(96, 6, '#8c1d18'); band(108, 6, '#e6d8b8'); band(118, 6, '#8c1d18');
  band(160, 4, '#e6d8b8'); band(168, 22, '#8c1d18'); band(194, 4, '#e6d8b8'); band(204, 14, '#2a1d16');
  for (let y = 0; y < S; y += 16) { g.fillStyle = 'rgba(230,216,184,.55)'; g.fillRect(70, y + 3, 10, 6); g.fillRect(226, y + 3, 10, 6); }
  for (let i = 0; i < 6000; i++) { const v = r() * 70; g.fillStyle = `rgba(${v},${v * 0.8},${v * 0.65},0.16)`; g.fillRect(r() * S, r() * S, 1, 2 + r() * 3); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function carpetTex2(base: string, a: string, b: string, seed: number) {
  const S = 256, c = makeCanvas(S, S), g = c.getContext('2d')!, r = mulberry32(seed);
  g.fillStyle = base; g.fillRect(0, 0, S, S);
  g.strokeStyle = a; g.lineWidth = 8; g.strokeRect(8, 8, S - 16, S - 16);
  g.strokeStyle = b; g.lineWidth = 4; g.strokeRect(24, 24, S - 48, S - 48);
  g.fillStyle = a; g.beginPath(); g.moveTo(S / 2, 36); g.lineTo(S - 36, S / 2); g.lineTo(S / 2, S - 36); g.lineTo(36, S / 2); g.closePath(); g.fill();
  g.fillStyle = base; g.beginPath(); g.moveTo(S / 2, 62); g.lineTo(S - 64, S / 2); g.lineTo(S / 2, S - 62); g.lineTo(64, S / 2); g.closePath(); g.fill();
  g.fillStyle = b; for (let i = 0; i < 8; i++) { const an = (i / 8) * 6.283; g.beginPath(); g.arc(S / 2 + Math.cos(an) * 34, S / 2 + Math.sin(an) * 34, 8, 0, 6.3); g.fill(); }
  g.fillStyle = a; g.beginPath(); g.arc(S / 2, S / 2, 14, 0, 6.3); g.fill();
  for (let i = 0; i < 3000; i++) { const v = r() * 50; g.fillStyle = `rgba(${v},${v * 0.5},${v * 0.4},0.16)`; g.fillRect(r() * S, r() * S, 2, 1); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function lotTex(w: number, d: number) {
  const W = 512, H = Math.round((512 * d) / w), c = makeCanvas(W, H), g = c.getContext('2d')!, r = mulberry32(12);
  g.fillStyle = '#b48a55'; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 9000; i++) { const v = 150 + r() * 60; g.fillStyle = `rgba(${v},${v * 0.75},${v * 0.45},0.3)`; g.fillRect(r() * W, r() * H, 2, 2); }
  g.strokeStyle = 'rgba(70,45,22,.35)'; g.lineWidth = 5; // old tyre tracks in the aisle
  for (const y of [0.42, 0.47, 0.55, 0.6]) { g.beginPath(); g.moveTo(0, y * H); g.bezierCurveTo(W * 0.3, y * H + 8, W * 0.6, y * H - 8, W, y * H); g.stroke(); }
  g.strokeStyle = 'rgba(240,230,205,.75)'; g.lineWidth = 3;
  const bayH = (6.5 / d) * H;
  for (let i = 0; i <= 6; i++) { const x = Math.min(W - 2, Math.max(2, (i / 6) * W)); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, bayH); g.moveTo(x, H - bayH); g.lineTo(x, H); g.stroke(); }
  const id = g.getImageData(0, 0, W, H), f = 26; // feathered edges -> the lot melts into the dune sand
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const e = Math.min(x, y, W - 1 - x, H - 1 - y) / f; id.data[(y * W + x) * 4 + 3] = 255 * Math.min(1, e); }
  g.putImageData(id, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function signTexture() {
  const c = makeCanvas(1024, 288), g = c.getContext('2d')!;
  g.fillStyle = '#3a1f12'; g.fillRect(0, 0, 1024, 288);
  g.strokeStyle = '#d9a441'; g.lineWidth = 12; g.strokeRect(12, 12, 1000, 264);
  g.strokeStyle = '#8c1d18'; g.lineWidth = 6; g.strokeRect(30, 30, 964, 228);
  g.fillStyle = '#f6e7c1'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = '900 78px Orbitron, sans-serif'; g.fillText('AL BADAYER', 512, 90);
  g.font = '900 56px Orbitron, sans-serif'; g.fillText('DESERT CAMP', 512, 160);
  g.font = '700 28px Orbitron, sans-serif'; g.fillStyle = '#f0b25a'; g.fillText('MAJLIS · BONFIRE · BBQ · 4x4 PARKING', 512, 220);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function smokeSprite() {
  const S = 64, c = makeCanvas(S, S), g = c.getContext('2d')!;
  const gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  gr.addColorStop(0, 'rgba(210,205,200,0.9)'); gr.addColorStop(0.5, 'rgba(165,160,155,0.42)'); gr.addColorStop(1, 'rgba(140,135,130,0)');
  g.fillStyle = gr; g.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

/* ------------------------------------------------------------------ helpers */
function cyl(m: MergeT, key: string, a: V3, b: V3, r: number, seg = 5) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), len = A.distanceTo(B);
  if (len < 1e-4) return;
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());
  g.applyMatrix4(new THREE.Matrix4().compose(A.clone().add(B).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)));
  m.add(key, g);
}
/** tiny non-indexed geometry merge (positions only) for the torch flame cones */
function mergeSimple(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const parts = list.map((g) => (g.index ? g.toNonIndexed() : g));
  let n = 0; for (const g of parts) n += g.getAttribute('position').count;
  const pos = new Float32Array(n * 3); let o = 0;
  for (const g of parts) { const a = g.getAttribute('position').array as Float32Array; pos.set(a, o); o += a.length; g.dispose(); }
  const out = new THREE.BufferGeometry(); out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  return out;
}

export function buildMainCamp(MergeCls: typeof MergeT, M: Mats): MainCamp {
  const r = mulberry32(4242), L = CAMP_L;
  const group = new THREE.Group(); group.name = 'al-badayer-camp';
  const mats: Mats = {
    ...M,
    roof: new THREE.MeshStandardMaterial({ map: roofTex(), roughness: 0.98, side: THREE.DoubleSide }),
    carpetB: new THREE.MeshStandardMaterial({ map: carpetTex2('#1d3a5e', '#e9d9a8', '#c0392b', 3), roughness: 1 }),
    carpetC: new THREE.MeshStandardMaterial({ map: carpetTex2('#5a1216', '#d9a441', '#e9d9a8', 9), roughness: 1 }),
    carpetD: new THREE.MeshStandardMaterial({ map: carpetTex2('#2f4a3a', '#e9d9a8', '#d9a441', 17), roughness: 1 }),
    steel: new THREE.MeshStandardMaterial({ color: 0xaab2ba, roughness: 0.35, metalness: 0.85 }),
    barrel: new THREE.MeshStandardMaterial({ color: 0x4b3320, roughness: 0.9 }),
    bread: new THREE.MeshStandardMaterial({ color: 0xd9a95c, roughness: 0.9 }),
    veg: new THREE.MeshStandardMaterial({ color: 0x4f8a3a, roughness: 0.8 }),
    redcloth: new THREE.MeshStandardMaterial({ color: 0x8c1d18, roughness: 1, side: THREE.DoubleSide }),
  };
  const bulbPts: number[] = [];

  /* ================================================================== GRAND MAJLIS TENT (Bayt al-Sha'ar) */
  const tent = new MergeCls();
  {
    const { x: cx, z: cz, w: W, d: D } = L.majlis, hx = W / 2, hd = D / 2, ov = 1.3, eaveO = 2.35;
    const P = (x: number, y: number, z: number): V3 => [cx + x, y, cz + z];
    const ridge = (x: number) => 4.6 - 0.004 * x * x;
    const yAt = (x: number, z: number) => ridge(x) - (Math.abs(z) / (hd + ov)) * (ridge(x) - eaveO);
    const n = 6, step = W / n;
    for (let i = 0; i < n; i++) {
      const xa = -hx + i * step, xb = xa + step;
      tent.quad('roof', P(xa, ridge(xa), 0), P(xb, ridge(xb), 0), P(xb, eaveO, -hd - ov), P(xa, eaveO, -hd - ov), 4, 4); // front slope (faces the bonfire)
      tent.quad('roof', P(xb, ridge(xb), 0), P(xa, ridge(xa), 0), P(xa, eaveO, hd + ov), P(xb, eaveO, hd + ov), 4, 4);
      tent.quad('wall', P(xa, eaveO, -hd - ov), P(xb, eaveO, -hd - ov), P(xb, eaveO - 0.7, -hd - ov), P(xa, eaveO - 0.7, -hd - ov), 4, 3); // front valance
      tent.quad('redcloth', P(xa, eaveO - 0.7, -hd - ov), P(xb, eaveO - 0.7, -hd - ov), P(xb, eaveO - 0.82, -hd - ov), P(xa, eaveO - 0.82, -hd - ov), 4, 3);
      tent.quad('wall', P(xa, 0, hd), P(xb, 0, hd), P(xb, yAt(xb, hd), hd), P(xa, yAt(xa, hd), hd), 4, 3); // full-height back wall
      tent.quad('redcloth', P(xa, 1.0, hd - 0.02), P(xb, 1.0, hd - 0.02), P(xb, 1.5, hd - 0.02), P(xa, 1.5, hd - 0.02), 4, 3); // red band
    }
    // short side screens at both ends (the long sides stay open)
    for (const sx of [-1, 1]) tent.quad('wall', P(sx * hx, 0, hd), P(sx * hx, 0, hd - 3.4), P(sx * hx, yAt(sx * hx, hd - 3.4) - 0.9, hd - 3.4), P(sx * hx, yAt(sx * hx, hd) - 0.1, hd), 4, 3);
    // poles: front + back rows, tall ridge poles
    for (let i = 0; i <= 6; i++) {
      const x = -hx + i * step;
      for (const z of [-hd, hd]) { const h = yAt(x, z); tent.add('wood', new THREE.CylinderGeometry(0.09, 0.11, h, 7), P(x, h / 2, z)); }
      tent.add('wood', new THREE.SphereGeometry(0.12, 6, 5), P(x, yAt(x, -hd) + 0.05, -hd));
    }
    for (const x of [-8, 0, 8]) { const h = ridge(x); tent.add('wood', new THREE.CylinderGeometry(0.1, 0.13, h, 7), P(x, h / 2, 0)); }
    tent.add('wood', new THREE.BoxGeometry(W + 1, 0.12, 0.14), P(0, 4.45, 0));
    // guy ropes + stakes at the four outer corners and mid-front
    for (const [x, z] of [[-hx, -hd - ov], [hx, -hd - ov], [-hx, hd + ov], [hx, hd + ov], [-4, -hd - ov], [4, -hd - ov]] as [number, number][]) {
      const sxn = Math.sign(x) || 1, szn = Math.sign(z);
      const a = P(x, eaveO, z), b = P(x + (Math.abs(x) > 5 ? sxn * 3.2 : 0), 0.05, z + szn * 3.4);
      cyl(tent, 'rope', a, b, 0.018, 4); tent.add('wood', new THREE.CylinderGeometry(0.04, 0.04, 0.5, 5), [b[0], 0.15, b[2]], [0.4 * -szn, 0, 0]);
    }
    // layered Arabic carpets
    tent.add('carpet', new THREE.BoxGeometry(22.6, 0.04, 9.8), P(0, 0.03, 0.4));
    tent.add('carpetB', new THREE.BoxGeometry(16, 0.04, 6.4), P(0, 0.07, -0.2));
    for (const x of [-6.2, 0, 6.2]) tent.add(x === 0 ? 'carpetC' : 'carpetD', new THREE.BoxGeometry(5, 0.04, 4.2), P(x, 0.11, -0.2));
    tent.add('carpetC', new THREE.BoxGeometry(14, 0.04, 3.2), P(0, 0.07, -hd - 2.6)); // entrance runner toward the fire
    // masnad floor cushions along the back wall and both ends + bolsters
    const seat = new THREE.BoxGeometry(1.8, 0.24, 1.0), back = new THREE.BoxGeometry(1.8, 0.7, 0.26), bolster = new THREE.CylinderGeometry(0.15, 0.15, 0.9, 8);
    for (let i = 0; i < 12; i++) {
      const k = 'cu' + (i % 3), x = -hx + 1.3 + i * 1.9;
      tent.add(k, seat.clone(), P(x, 0.2, hd - 0.9)); tent.add(k, back.clone(), P(x, 0.5, hd - 0.3), [-0.14, 0, 0]);
      tent.add('cu' + ((i + 1) % 3), bolster.clone(), P(x + 0.5, 0.42, hd - 1.3), [0, 0, Math.PI / 2]);
    }
    for (const sx of [-1, 1]) for (let i = 0; i < 3; i++) {
      const k = 'cu' + ((i + 1) % 3), z = hd - 3.6 - i * 1.9;
      tent.add(k, seat.clone(), P(sx * (hx - 1.3), 0.2, z), [0, Math.PI / 2, 0]); tent.add(k, back.clone(), P(sx * (hx - 0.7), 0.5, z), [0.0, Math.PI / 2, sx * 0.14]);
    }
    // low tables with brass trays, dallahs, cups and date plates
    const dallah = (x: number, z: number, ry: number) => {
      tent.add('brass', new THREE.CylinderGeometry(0.07, 0.13, 0.26, 10), P(x, 0.54, z)); tent.add('brass', new THREE.ConeGeometry(0.075, 0.16, 10), P(x, 0.75, z));
      tent.add('brass', new THREE.CylinderGeometry(0.02, 0.03, 0.26, 5), P(x + Math.cos(ry) * 0.16, 0.62, z - Math.sin(ry) * 0.16), [0, 0, -0.9 * Math.cos(ry)]);
      tent.add('brass', new THREE.TorusGeometry(0.07, 0.014, 5, 10), P(x - Math.cos(ry) * 0.13, 0.6, z + Math.sin(ry) * 0.13), [0, ry + Math.PI / 2, 0]);
    };
    for (const [tx, tz] of [[-6.2, -0.2], [0, -0.2], [6.2, -0.2], [-3.2, 3.2], [3.2, 3.2]] as [number, number][]) {
      tent.add('wood', new THREE.CylinderGeometry(0.1, 0.24, 0.34, 8), P(tx, 0.2, tz));
      tent.add('brass', new THREE.CylinderGeometry(0.62, 0.62, 0.04, 18), P(tx, 0.39, tz));
      dallah(tx - 0.2, tz, 0.3); if (tx !== 0) dallah(tx + 0.25, tz - 0.2, 2.5);
      for (let i = 0; i < 5; i++) tent.add('cloth', new THREE.CylinderGeometry(0.03, 0.022, 0.05, 7), P(tx - 0.22 + i * 0.1, 0.44, tz + 0.3));
      tent.add('bread', new THREE.CylinderGeometry(0.16, 0.16, 0.05, 10), P(tx + 0.3, 0.44, tz + 0.15)); tent.add('meat', new THREE.SphereGeometry(0.05, 6, 5), P(tx + 0.28, 0.5, tz + 0.15));
    }
    // coffee corner: brazier with glowing coals + a row of dallahs
    tent.add('iron', new THREE.CylinderGeometry(0.34, 0.2, 0.28, 10), P(-hx + 2.2, 0.22, -hd + 1.2));
    tent.add('coals', new THREE.CircleGeometry(0.3, 10), P(-hx + 2.2, 0.37, -hd + 1.2), [-Math.PI / 2, 0, 0]);
    for (let i = 0; i < 3; i++) dallah(-hx + 1.8 + i * 0.45, -hd + 1.8, i);
    // hanging brass lanterns + warm lantern strings
    for (const [x, z] of [[-9, -1.4], [-3, -1.4], [3, -1.4], [9, -1.4], [-6, 2.4], [6, 2.4]] as [number, number][]) {
      const top = yAt(x, z) - 0.05, y = top - 1.2;
      cyl(tent, 'rope', P(x, top, z), P(x, y + 0.3, z), 0.012, 4);
      tent.add('lantern', new THREE.CylinderGeometry(0.14, 0.14, 0.34, 8), P(x, y, z)); tent.add('brass', new THREE.ConeGeometry(0.18, 0.14, 8), P(x, y + 0.24, z)); tent.add('brass', new THREE.CylinderGeometry(0.15, 0.1, 0.05, 8), P(x, y - 0.2, z));
      bulbPts.push(cx + x, y, cz + z);
    }
    const string = (a: V3, b: V3, sag: number, nb: number) => {
      let prev = a;
      for (let i = 1; i <= nb; i++) {
        const u = i / nb, p: V3 = [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u - sag * 4 * u * (1 - u), a[2] + (b[2] - a[2]) * u];
        cyl(tent, 'rope', prev, p, 0.012, 4);
        if (i < nb) { tent.add('lantern', new THREE.SphereGeometry(0.09, 6, 5), [p[0], p[1] - 0.08, p[2]]); bulbPts.push(p[0], p[1] - 0.08, p[2]); }
        prev = p;
      }
    };
    for (let i = 0; i < 6; i++) { // along the front and back eaves
      const xa = -hx + i * step, xb = xa + step;
      string(P(xa, yAt(xa, -hd) - 0.1, -hd), P(xb, yAt(xb, -hd) - 0.1, -hd), 0.45, 4);
      string(P(xa, yAt(xa, hd) - 0.15, hd - 0.1), P(xb, yAt(xb, hd) - 0.15, hd - 0.1), 0.4, 4);
    }
    for (const x of [-8, 0, 8]) string(P(x, yAt(x, 0) - 0.1, 0), P(x, yAt(x, -hd) - 0.1, -hd), 0.35, 4);
  }
  tent.build(group, mats, ['roof', 'wall', 'wood']);

  /* ================================================================== BONFIRE PLAZA: stone ring, logs, seating circle, string-light posts */
  const plaza = new MergeCls();
  const fireG = new THREE.Group(); group.add(fireG);
  const flames: THREE.Mesh[] = [];
  {
    plaza.add('carpet', new THREE.CircleGeometry(8.6, 44), [0, 0.02, 0], [-Math.PI / 2, 0, 0]);
    const ring = 2.1, stoneG = new THREE.IcosahedronGeometry(1, 0);
    for (let i = 0; i < 22; i++) { const a = (i / 22) * Math.PI * 2, s = 0.34 + r() * 0.12; plaza.add('stone', stoneG.clone(), [Math.cos(a) * ring, 0.2, Math.sin(a) * ring], [r() * 3, r() * 6, r() * 3], [s * 1.3, s * 0.85, s]); }
    for (let i = 0; i < 12; i++) { // teepee of logs
      const a = (i / 12) * Math.PI * 2 + 0.3, top: V3 = [Math.cos(a) * 0.15, 1.7 + (i % 3) * 0.12, Math.sin(a) * 0.15], base: V3 = [Math.cos(a) * 1.15, 0.26, Math.sin(a) * 1.15];
      cyl(plaza, i % 3 ? 'wood' : 'char', base, top, 0.1 + (i % 2) * 0.03, 7);
    }
    plaza.add('coals', new THREE.CircleGeometry(1.5, 22), [0, 0.24, 0], [-Math.PI / 2, 0, 0]);
    // seating circle: split-log benches + cushions
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + 0.15, rr = 5.6, x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      plaza.add('wood', new THREE.CylinderGeometry(0.26, 0.26, 2.3, 9), [x, 0.3, z], [0, -a + Math.PI / 2, Math.PI / 2]);
      plaza.add('cu' + (i % 3), new THREE.BoxGeometry(1.6, 0.14, 0.55), [x, 0.6, z], [0, -a + Math.PI / 2, 0]);
      for (const s of [-1, 1]) plaza.add('wood', new THREE.BoxGeometry(0.12, 0.3, 0.12), [x + Math.sin(a) * s * 1.0, 0.1, z - Math.cos(a) * s * 1.0]);
    }
    // string-light posts (taller poles around the plaza) + firewood stack
    const posts: V3[] = [];
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2 + 0.5; posts.push([Math.cos(a) * 12.5, 5.2, Math.sin(a) * 12.5]); }
    for (const p of posts) plaza.add('wood', new THREE.CylinderGeometry(0.1, 0.14, 5.2, 7), [p[0], 2.6, p[2]]);
    const strand = (a: V3, b: V3, sag: number, nb: number) => {
      let prev = a;
      for (let i = 1; i <= nb; i++) {
        const u = i / nb, p: V3 = [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u - sag * 4 * u * (1 - u), a[2] + (b[2] - a[2]) * u];
        cyl(plaza, 'rope', prev, p, 0.012, 4);
        if (i < nb) { plaza.add('lantern', new THREE.SphereGeometry(0.1, 6, 5), [p[0], p[1] - 0.08, p[2]]); bulbPts.push(p[0], p[1] - 0.08, p[2]); }
        prev = p;
      }
    };
    for (let i = 0; i < 6; i++) strand(posts[i], posts[(i + 1) % 6], 0.9, 9);
    for (let i = 0; i < 6; i += 3) strand(posts[i], [0, 4.0, 0], 1.0, 10); // spokes to a hanging hub
    for (const [tx, tz] of [[-7, 22], [7, 22]] as [number, number][]) { // tent <-> plaza links
      let best = posts[0]; for (const p of posts) if (Math.hypot(p[0] - tx, p[2] - tz) < Math.hypot(best[0] - tx, best[2] - tz)) best = p;
      strand([tx, 2.7, tz], best, 0.7, 8);
    }
    for (let i = 0; i < 9; i++) plaza.add(i % 2 ? 'wood' : 'char', new THREE.CylinderGeometry(0.1, 0.11, 1.0, 7), [-3.4 + (i % 3) * 0.24, 0.12 + Math.floor(i / 3) * 0.2, 9.6], [0, 0.1, Math.PI / 2]);
  }
  plaza.build(group, mats, ['stone', 'wood']);
  // flames (additive, no PointLight)
  const defs: [number, number, number, number, number, number][] = [
    [0, 0, 0.78, 3.4, 0xff5a12, 0.78], [0.35, 0.2, 0.55, 2.5, 0xff8a1e, 0.8], [-0.32, -0.25, 0.56, 2.7, 0xff7014, 0.8], [0.1, -0.4, 0.42, 2.0, 0xffb02e, 0.85],
    [0, 0.05, 0.4, 2.1, 0xffe066, 0.9], [-0.45, 0.32, 0.4, 1.7, 0xff6a10, 0.8], [0.5, -0.1, 0.36, 1.8, 0xffa020, 0.8], [-0.1, 0.5, 0.34, 1.5, 0xffd040, 0.85],
  ];
  for (const [x, z, rad, h, c, o] of defs) {
    const g = new THREE.ConeGeometry(rad, h, 9, 1, true); g.translate(0, h / 2, 0);
    const f = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    f.position.set(x, 0.3, z); f.userData = { ph: r() * 6.28 }; fireG.add(f); flames.push(f);
  }
  const mkGlow = (parent: THREE.Object3D, size: number, c: number, y: number, x = 0, z = 0) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: c, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, opacity: 0.5 }));
    s.scale.set(size, size, 1); s.position.set(x, y, z); parent.add(s); return s;
  };
  const glow = mkGlow(fireG, 16, 0xff8a2a, 1.6), glow2 = mkGlow(fireG, 5, 0xffd27a, 1.2), glowGround = mkGlow(fireG, 22, 0xff7a20, 0.3);
  const sparkSet = (n: number, size: number, parent: THREE.Object3D) => {
    const p = new Float32Array(n * 3), v = new Float32Array(n * 3), age = new Float32Array(n), life = new Float32Array(n).fill(1);
    for (let i = 0; i < n; i++) { age[i] = r() * 2; life[i] = 1 + r() * 2; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ map: glowTex, color: 0xffa23a, size, sizeAttenuation: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    pts.frustumCulled = false; parent.add(pts); return { pts, p, v, age, life };
  };
  const sparks = sparkSet(150, 0.4, fireG);

  /* ================================================================== BBQ GRILL STATION + picnic tables + barrels */
  const bbq = new THREE.Group(); bbq.position.set(L.bbq.x, 0, L.bbq.z); group.add(bbq);
  const gm = new MergeCls();
  const BL = L.bbq.len; // long axis = z
  {
    for (const z of [-BL / 2 + 0.5, BL / 2 - 0.5]) gm.add('stone', new THREE.BoxGeometry(1.5, 0.95, 1.1), [0, 0.475, z]);
    gm.add('stone', new THREE.BoxGeometry(1.5, 0.95, BL - 2.2), [0, 0.475, 0]);
    gm.add('stone', new THREE.BoxGeometry(1.7, 0.12, BL), [0, 0.99, 0]);
    // steel firebox + grate bars
    gm.add('steel', new THREE.BoxGeometry(1.4, 0.22, BL - 1.0), [0, 1.14, 0]);
    for (let i = 0; i < 36; i++) gm.add('iron', new THREE.BoxGeometry(1.3, 0.014, 0.014), [0, 1.27, -BL / 2 + 0.6 + (i / 35) * (BL - 1.2)]);
    for (const x of [-0.65, 0.65]) gm.add('iron', new THREE.BoxGeometry(0.03, 0.03, BL - 1.0), [x, 1.26, 0]);
    // steel back hood + chimneys
    gm.add('steel', new THREE.BoxGeometry(0.1, 1.7, BL - 0.8), [-0.78, 2.0, 0]);
    gm.add('steel', new THREE.BoxGeometry(0.9, 0.08, BL - 0.8), [-0.4, 2.86, 0], [0, 0, -0.3]);
    for (const z of [-2, 0, 2]) gm.add('steel', new THREE.CylinderGeometry(0.14, 0.17, 1.0, 9), [-0.78, 3.3, z]);
    for (const z of [-BL / 2 + 0.4, BL / 2 - 0.4]) gm.add('steel', new THREE.CylinderGeometry(0.04, 0.04, 2.0, 6), [-0.78, 1.9, z]);
    // skewers: meat, veg and kofta on the grate
    for (let i = 0; i < 24; i++) {
      const z = -BL / 2 + 0.8 + (i / 23) * (BL - 1.6), k = i % 4 === 0 ? 'veg' : i % 3 === 0 ? 'bread' : 'meat';
      gm.add('iron', new THREE.CylinderGeometry(0.01, 0.01, 1.5, 4), [0, 1.33, z], [0, 0, Math.PI / 2]);
      for (let j = 0; j < 4; j++) gm.add(k, new THREE.BoxGeometry(0.12, 0.09, 0.1), [-0.4 + j * 0.27, 1.34, z]);
    }
    // wooden prep counters + steel trays with food at both ends, hanging utensils
    for (const s of [-1, 1]) {
      gm.add('wood', new THREE.BoxGeometry(1.6, 0.9, 1.0), [1.7, 0.45, s * (BL / 2 - 1.2)]); gm.add('steel', new THREE.BoxGeometry(1.2, 0.05, 0.7), [1.7, 0.93, s * (BL / 2 - 1.2)]);
      for (let i = 0; i < 4; i++) gm.add(i % 2 ? 'bread' : 'meat', new THREE.CylinderGeometry(0.16, 0.16, 0.08, 9), [1.35 + (i % 2) * 0.4, 1.0, s * (BL / 2 - 1.2) + (i < 2 ? -0.15 : 0.15)]);
    }
    for (let i = 0; i < 6; i++) gm.add('iron', new THREE.BoxGeometry(0.02, 0.5, 0.03), [-0.84, 2.3, -2.4 + i * 0.95]);
    // little lamp posts at the ends of the station
    for (const z of [-BL / 2 - 0.3, BL / 2 + 0.3]) { gm.add('wood', new THREE.CylinderGeometry(0.05, 0.06, 2.8, 6), [1.0, 1.4, z]); gm.add('lantern', new THREE.SphereGeometry(0.13, 7, 6), [1.0, 2.85, z]); bulbPts.push(L.bbq.x + 1.0, 2.85, L.bbq.z + z); }
  }
  gm.build(bbq, mats, ['stone', 'steel', 'wood']);
  const bbqCoals = new THREE.Mesh(new THREE.PlaneGeometry(1.2, BL - 1.2), M.coals); bbqCoals.rotation.x = -Math.PI / 2; bbqCoals.position.y = 1.26; bbq.add(bbqCoals);
  const bbqGlow = mkGlow(bbq, 6, 0xff7a20, 1.5, 0, 0);
  const bbqSparks = sparkSet(40, 0.18, bbq);

  const props = new MergeCls();
  {
    // picnic tables with benches
    for (const [tx, tz] of L.tables) {
      props.add('wood', new THREE.BoxGeometry(2.4, 0.08, 1.0), [tx, 0.8, tz]);
      for (const s of [-1, 1]) props.add('wood', new THREE.BoxGeometry(2.4, 0.07, 0.34), [tx, 0.46, tz + s * 0.85]);
      for (const x of [-1, 1]) props.add('wood', new THREE.BoxGeometry(0.1, 0.8, 2.0), [tx + x * 0.9, 0.4, tz]);
      props.add('redcloth', new THREE.BoxGeometry(2.0, 0.012, 0.7), [tx, 0.85, tz]);
      props.add('bread', new THREE.CylinderGeometry(0.2, 0.2, 0.05, 10), [tx - 0.5, 0.89, tz]); props.add('meat', new THREE.CylinderGeometry(0.17, 0.17, 0.06, 10), [tx + 0.1, 0.89, tz]); props.add('veg', new THREE.CylinderGeometry(0.15, 0.15, 0.05, 10), [tx + 0.65, 0.89, tz]);
      props.add('brass', new THREE.CylinderGeometry(0.06, 0.1, 0.24, 8), [tx - 0.9, 0.97, tz + 0.1]);
    }
    // water barrels + firewood by the BBQ and the tent
    for (const [bx, bz] of [[-17.5, -3], [-17.8, -1.7], [-16.8, -2.4], [12, 21], [13.2, 21.6], [-13, 21.4], [12, -16], [-15.5, -16]] as [number, number][]) {
      props.add('barrel', new THREE.CylinderGeometry(0.42, 0.46, 0.95, 12), [bx, 0.475, bz]);
      for (const y of [0.2, 0.75]) props.add('iron', new THREE.CylinderGeometry(0.47, 0.47, 0.05, 12), [bx, y, bz]);
    }
    for (let i = 0; i < 12; i++) props.add(i % 3 ? 'wood' : 'char', new THREE.CylinderGeometry(0.1, 0.11, 1.2, 7), [-19 + (i % 4) * 0.24, 0.12 + Math.floor(i / 4) * 0.2, 6.5], [0, 0, Math.PI / 2]);
    // camels resting beside the Majlis
    const camel = (x: number, z: number, ry: number) => {
      const c = Math.cos(ry), s = Math.sin(ry), W = (lx: number, lz: number): V3 => [x + lx * c + lz * s, 0, z - lx * s + lz * c];
      const put = (g: THREE.BufferGeometry, lx: number, y: number, lz: number, rx = 0, rz = 0, sc: V3 = [1, 1, 1]) => { const w = W(lx, lz); props.add('camel', g, [w[0], y, w[2]], [rx, ry, rz], sc); };
      put(new THREE.BoxGeometry(0.8, 0.75, 1.9), 0, 0.62, 0); put(new THREE.SphereGeometry(0.34, 8, 6), 0, 1.15, -0.1, 0, 0, [1, 1.1, 1.15]);
      put(new THREE.CylinderGeometry(0.15, 0.22, 1.2, 7), 0, 1.2, 1.1, 0.55); put(new THREE.BoxGeometry(0.28, 0.3, 0.55), 0, 1.78, 1.6, 0.25);
      for (const [lx, lz] of [[-0.3, 0.7], [0.3, 0.7], [-0.3, -0.7], [0.3, -0.7]]) put(new THREE.BoxGeometry(0.16, 0.38, 0.5), lx, 0.2, lz);
    };
    camel(-19.5, 31, 1.4); camel(-22, 27.5, 1.9); camel(-23.5, 33.5, 1.2);
    // gate sign posts
    const sx = L.sign.x, sz = L.sign.z;
    for (const s of [-2.6, 2.6]) props.add('wood', new THREE.CylinderGeometry(0.12, 0.15, 3.4, 7), [sx + s, 1.7, sz]);
    props.add('wood', new THREE.BoxGeometry(6, 0.18, 0.2), [sx, 3.5, sz]);
    // parking: log wheel-stops on every bay + gate posts
    const lot = L.lot, lx0 = lot.x - lot.w / 2, lz0 = lot.z - lot.d / 2;
    for (let i = 0; i < 6; i++) for (const rowz of [lz0 + 0.12, lz0 + lot.d - 0.12]) props.add('wood', new THREE.CylinderGeometry(0.14, 0.14, 3.0, 7), [lx0 + (i + 0.5) * (lot.w / 6), 0.14, rowz], [0, 0, Math.PI / 2]);
    for (let i = 0; i <= 6; i++) for (const rowz of [lz0 + 0.1, lz0 + lot.d - 0.1]) props.add('wood', new THREE.CylinderGeometry(0.1, 0.1, 0.5, 6), [lx0 + (i / 6) * lot.w, 0.25, rowz]);
    for (const s of [-1, 1]) props.add('wood', new THREE.CylinderGeometry(0.12, 0.15, 3.0, 7), [lot.x + s * 4, 1.5, lz0 - 1.8]);
    props.add('wood', new THREE.BoxGeometry(8.2, 0.16, 0.18), [lot.x, 2.9, lz0 - 1.8]);
    // perimeter torches (wooden poles + iron bowls with glowing coals)
    for (const [tx, tz] of L.torches) {
      props.add('wood', new THREE.CylinderGeometry(0.06, 0.09, 2.5, 6), [tx, 1.25, tz]); props.add('iron', new THREE.CylinderGeometry(0.17, 0.1, 0.22, 8), [tx, 2.55, tz]); props.add('coals', new THREE.CircleGeometry(0.14, 8), [tx, 2.67, tz], [-Math.PI / 2, 0, 0]);
    }
  }
  props.build(group, mats, ['wood', 'barrel', 'camel']);
  const signMat = new THREE.MeshStandardMaterial({ map: signTexture(), emissiveMap: signTexture(), emissive: 0xffffff, emissiveIntensity: 0.2, roughness: 0.8 });
  const sign = new THREE.Mesh(new THREE.BoxGeometry(5.4, 1.5, 0.1), signMat);
  sign.position.set(L.sign.x, 2.6, L.sign.z); sign.rotation.y = Math.PI; group.add(sign); // front face looks north, toward the highway
  const signBack = new THREE.Mesh(new THREE.PlaneGeometry(5.4, 1.5), signMat); signBack.position.set(L.sign.x, 2.6, L.sign.z + 0.06); group.add(signBack); // readable from inside the camp

  /* ================================================================== sandy 4x4 parking lot */
  {
    const lot = L.lot, geo = new THREE.PlaneGeometry(lot.w, lot.d); geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({ map: lotTex(lot.w, lot.d), roughness: 1, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const m = new THREE.Mesh(geo, mat); m.position.set(lot.x, 0.03, lot.z); m.receiveShadow = true; m.renderOrder = 1; group.add(m);
  }

  /* ================================================================== torch flames + string-light bulbs as additive glow Points (one draw call each) */
  const torchPos: number[] = [];
  for (const [tx, tz] of L.torches) torchPos.push(tx, 2.95, tz);
  const torchFlameGeo = (() => {
    const g = new THREE.ConeGeometry(0.15, 0.6, 7, 1, true); g.translate(0, 0.3, 0);
    const list: THREE.BufferGeometry[] = [];
    for (const [tx, tz] of L.torches) { const c = g.clone(); c.translate(tx, 2.62, tz); list.push(c); }
    return mergeSimple(list);
  })();
  const torchFlame = new THREE.Mesh(torchFlameGeo, new THREE.MeshBasicMaterial({ color: 0xffb040, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  torchFlame.frustumCulled = false; group.add(torchFlame);
  const mkPoints = (pos: number[], size: number, color: number) => {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const p = new THREE.Points(g, new THREE.PointsMaterial({ map: glowTex, color, size, sizeAttenuation: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    p.frustumCulled = false; p.renderOrder = 5; group.add(p); return p.material as THREE.PointsMaterial;
  };
  const torchGlow = mkPoints(torchPos, 3.2, 0xff9a30);
  const bulbGlow = mkPoints(bulbPts, 1.5, 0xffb454);

  /* ================================================================== smoke columns: bonfire (tall) + BBQ (sizzle) */
  const st = smokeSprite();
  const smoke: { s: THREE.Sprite; age: number; life: number; src: 0 | 1 }[] = [];
  for (let i = 0; i < 34; i++) {
    const src: 0 | 1 = i < 22 ? 0 : 1;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: st, color: src ? 0xb9b3ab : 0x8d8781, transparent: true, depthWrite: false, opacity: 0, fog: true }));
    s.renderOrder = 6; (src ? bbq : fireG).add(s);
    smoke.push({ s, age: r() * 4, life: src ? 2.6 + r() * 1.4 : 4.5 + r() * 2.2, src });
  }

  /* ------------------------------------------------------------------ per-frame */
  const phase = r() * 10;
  const stepSparks = (S: ReturnType<typeof sparkSet>, dt: number, spread: number, up: number, y0: number, spreadLen = 0) => {
    const { p, v, age, life } = S;
    for (let i = 0; i < life.length; i++) {
      age[i] += dt;
      if (age[i] >= life[i]) {
        age[i] = 0; life[i] = 0.9 + Math.random() * 1.8;
        p[i * 3] = (Math.random() - 0.5) * spread; p[i * 3 + 1] = y0 + Math.random() * 0.4; p[i * 3 + 2] = (Math.random() - 0.5) * (spreadLen || spread);
        v[i * 3] = (Math.random() - 0.5) * 1.1; v[i * 3 + 1] = up * (0.55 + Math.random() * 0.9); v[i * 3 + 2] = (Math.random() - 0.5) * 1.1;
      }
      v[i * 3] += (Math.random() - 0.5) * 3.2 * dt; v[i * 3 + 2] += (Math.random() - 0.5) * 3.2 * dt + 0.3 * dt; v[i * 3 + 1] *= 1 - 0.14 * dt;
      p[i * 3] += v[i * 3] * dt; p[i * 3 + 1] += v[i * 3 + 1] * dt; p[i * 3 + 2] += v[i * 3 + 2] * dt;
    }
    S.pts.geometry.attributes.position.needsUpdate = true;
  };
  const update = (dt: number, t: number, lamp: number) => {
    const fl = 0.85 + 0.15 * Math.sin(t * 13 + phase) + 0.1 * Math.sin(t * 29 + phase * 2) + 0.07 * Math.sin(t * 47 + phase * 3);
    for (const f of flames) {
      const u = f.userData as { ph: number };
      const k = 0.82 + 0.3 * Math.sin(t * (8 + u.ph) + u.ph * 3) * fl;
      f.scale.set(0.9 + 0.14 * Math.sin(t * 11 + u.ph), k * fl, 0.9 + 0.14 * Math.cos(t * 13 + u.ph));
      f.rotation.y = t * 1.3 + u.ph; f.rotation.z = 0.07 * Math.sin(t * 7 + u.ph * 2);
    }
    const dark = 0.35 + 0.65 * lamp;
    (glow.material as THREE.SpriteMaterial).opacity = dark * 0.6 * fl; glow.scale.setScalar(13 + 5 * lamp + 1.5 * fl);
    (glow2.material as THREE.SpriteMaterial).opacity = (0.35 + 0.4 * lamp) * fl;
    (glowGround.material as THREE.SpriteMaterial).opacity = lamp * 0.45 * fl;
    (bbqGlow.material as THREE.SpriteMaterial).opacity = (0.25 + 0.5 * lamp) * (0.85 + 0.15 * Math.sin(t * 9 + phase));
    stepSparks(sparks, dt, 1.2, 4.2, 0.6);
    (sparks.pts.material as THREE.PointsMaterial).opacity = 0.65 + 0.35 * lamp;
    stepSparks(bbqSparks, dt, 0.8, 1.8, 1.3, BL - 1.5);
    (bbqSparks.pts.material as THREE.PointsMaterial).opacity = 0.5 + 0.4 * lamp;
    torchGlow.opacity = (0.15 + 0.85 * lamp) * (0.85 + 0.15 * Math.sin(t * 17 + phase));
    (torchFlame.material as THREE.MeshBasicMaterial).opacity = 0.55 + 0.2 * Math.sin(t * 15 + phase) + 0.2 * lamp;
    bulbGlow.opacity = 0.04 + 0.9 * lamp;
    signMat.emissiveIntensity = 0.15 + lamp * 0.55;
    for (const s of smoke) {
      s.age += dt;
      if (s.age >= s.life) { s.age = 0; s.life = (s.src ? 2.6 : 4.5) + Math.random() * (s.src ? 1.4 : 2.2); }
      const u = s.age / s.life, mat = s.s.material as THREE.SpriteMaterial;
      if (s.src === 0) {
        s.s.position.set(0.3 + 3.2 * u * u + Math.sin(t * 0.7 + u * 6 + phase) * 0.5 * u * 3, 1.6 + u * 11, Math.cos(t * 0.5 + u * 5 + phase) * 0.4 * u * 3);
        const sc = 1.2 + u * 6.5; s.s.scale.set(sc, sc, 1); mat.opacity = Math.min(1, u * 6) * (1 - u) * 0.34;
      } else {
        s.s.position.set(-0.6 - 1.4 * u + Math.sin(t * 0.9 + u * 7 + phase) * 0.15, 1.5 + u * 4.4, -BL / 2 + 0.8 + ((phase + s.life * 3.7) % 1) * (BL - 1.6));
        const sc = 0.5 + u * 2.2; s.s.scale.set(sc, sc, 1); mat.opacity = Math.min(1, u * 6) * (1 - u) * 0.24;
      }
    }
  };
  return { group, update };
}
