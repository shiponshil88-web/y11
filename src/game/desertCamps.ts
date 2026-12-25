import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { glowTex } from './shared';
import { makeCanvas, mulberry32 } from './math';
import { CAMP } from './desertCore';
import { buildMainCamp, type MainCamp } from './mainCamp';

/**
 * GULF DESERT CAMPS (G on foot, anywhere in the dunes): a traditional woven MAJLIS tent (sadu-striped goat-hair roof, carpets, floor cushions,
 * dallah coffee pot), a glowing bonfire with rising sparks + smoke, a BBQ grill and a ring of seating. Three player rigs are recycled
 * (max 3 desert camps) + the pre-built MAIN camp: AL BADAYER DESERT CAMP (mainCamp.ts; pond + palms live in desertBuild). Fire light = emissive materials
 * + additive glow sprites + Points sparks: no PointLights.
 */
export const MAX_DESERT_CAMPS = 3;
export interface DCamp { x: number; z: number; yaw: number }

/* ------------------------------------------------------------------ textures */
function saduTex() {
  const S = 256, c = makeCanvas(S, S), g = c.getContext('2d')!, r = mulberry32(77);
  g.fillStyle = '#2b1d14'; g.fillRect(0, 0, S, S);
  const band = (y: number, h: number, col: string) => { g.fillStyle = col; g.fillRect(0, y, S, h); };
  band(0, 24, '#7a1f17'); band(24, 6, '#e9dcc0'); band(30, 34, '#3a2619');
  // diamonds
  for (let x = 0; x < S; x += 32) { g.fillStyle = '#d9a441'; g.beginPath(); g.moveTo(x + 16, 34); g.lineTo(x + 28, 47); g.lineTo(x + 16, 60); g.lineTo(x + 4, 47); g.closePath(); g.fill(); g.fillStyle = '#7a1f17'; g.fillRect(x + 13, 44, 6, 6); }
  band(64, 6, '#e9dcc0'); band(70, 40, '#a8341f'); band(110, 4, '#e9dcc0');
  for (let x = 0; x < S; x += 16) { g.fillStyle = '#2b1d14'; g.beginPath(); g.moveTo(x, 120); g.lineTo(x + 8, 150); g.lineTo(x + 16, 120); g.closePath(); g.fill(); }
  band(114, 6, '#d9a441'); band(150, 22, '#e9dcc0'); band(172, 28, '#2b1d14'); band(200, 6, '#d9a441'); band(206, 50, '#7a1f17');
  for (let x = 0; x < S; x += 24) { g.fillStyle = '#e9dcc0'; g.fillRect(x + 10, 214, 4, 34); g.fillStyle = '#d9a441'; g.fillRect(x + 4, 226, 16, 6); }
  for (let i = 0; i < 4200; i++) { const v = r() * 60; g.fillStyle = `rgba(${v},${v * 0.8},${v * 0.6},0.14)`; g.fillRect(r() * S, r() * S, 1 + r() * 2, 1); }
  for (let y = 0; y < S; y += 3) { g.fillStyle = 'rgba(0,0,0,.08)'; g.fillRect(0, y, S, 1); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function carpetTex() {
  const S = 256, c = makeCanvas(S, S), g = c.getContext('2d')!, r = mulberry32(31);
  g.fillStyle = '#7d1a1c'; g.fillRect(0, 0, S, S);
  g.strokeStyle = '#e9d9a8'; g.lineWidth = 6; g.strokeRect(10, 10, S - 20, S - 20);
  g.strokeStyle = '#1d3a5e'; g.lineWidth = 10; g.strokeRect(24, 24, S - 48, S - 48);
  g.strokeStyle = '#d9a441'; g.lineWidth = 3; g.strokeRect(38, 38, S - 76, S - 76);
  g.fillStyle = '#1d3a5e'; g.beginPath(); g.moveTo(S / 2, 52); g.lineTo(S - 52, S / 2); g.lineTo(S / 2, S - 52); g.lineTo(52, S / 2); g.closePath(); g.fill();
  g.fillStyle = '#c0392b'; g.beginPath(); g.moveTo(S / 2, 78); g.lineTo(S - 80, S / 2); g.lineTo(S / 2, S - 78); g.lineTo(80, S / 2); g.closePath(); g.fill();
  g.fillStyle = '#e9d9a8'; g.beginPath(); g.arc(S / 2, S / 2, 20, 0, 6.3); g.fill(); g.fillStyle = '#7d1a1c'; g.beginPath(); g.arc(S / 2, S / 2, 9, 0, 6.3); g.fill();
  for (const [x, y] of [[62, 62], [S - 62, 62], [62, S - 62], [S - 62, S - 62]]) { g.fillStyle = '#d9a441'; g.beginPath(); g.arc(x, y, 8, 0, 6.3); g.fill(); }
  for (let i = 0; i < 3500; i++) { const v = r() * 50; g.fillStyle = `rgba(${v},${v * 0.5},${v * 0.4},0.18)`; g.fillRect(r() * S, r() * S, 2, 1); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
let smokeTexture: THREE.Texture | null = null;
function smokeTex() {
  if (smokeTexture) return smokeTexture;
  const S = 64, c = makeCanvas(S, S), g = c.getContext('2d')!;
  const gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  gr.addColorStop(0, 'rgba(200,195,190,0.9)'); gr.addColorStop(0.5, 'rgba(160,155,150,0.42)'); gr.addColorStop(1, 'rgba(140,135,130,0)');
  g.fillStyle = gr; g.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return (smokeTexture = t);
}
function signTex(text: string, sub: string) {
  const c = makeCanvas(512, 160), g = c.getContext('2d')!;
  g.fillStyle = '#5a3a1e'; g.fillRect(0, 0, 512, 160);
  g.strokeStyle = '#d9a441'; g.lineWidth = 8; g.strokeRect(8, 8, 496, 144);
  g.fillStyle = '#f6e7c1'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = '900 52px Orbitron, sans-serif'; g.fillText(text, 256, 66);
  g.font = '700 24px Orbitron, sans-serif'; g.fillStyle = '#f0b25a'; g.fillText(sub, 256, 122);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

/* ------------------------------------------------------------------ geometry accumulator (one merged mesh per material key) */
export type V3 = [number, number, number];
export class Merge {
  private readonly m = new Map<string, THREE.BufferGeometry[]>();
  private readonly mt = new THREE.Matrix4(); private readonly q = new THREE.Quaternion(); private readonly e = new THREE.Euler(); private readonly p = new THREE.Vector3(); private readonly s = new THREE.Vector3();
  add(key: string, geo: THREE.BufferGeometry, pos: V3 = [0, 0, 0], rot: V3 = [0, 0, 0], sc: V3 = [1, 1, 1]) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (geo.index) geo.dispose();
    g.applyMatrix4(this.mt.compose(this.p.set(...pos), this.q.setFromEuler(this.e.set(rot[0], rot[1], rot[2], 'YXZ')), this.s.set(...sc)));
    for (const n of Object.keys(g.attributes)) if (n !== 'position' && n !== 'normal' && n !== 'uv') g.deleteAttribute(n);
    let list = this.m.get(key); if (!list) this.m.set(key, (list = [])); list.push(g);
  }
  quad(key: string, a: V3, b: V3, c: V3, d: V3, su = 3, sv = 3) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), D = new THREE.Vector3(...d);
    const u = A.distanceTo(B) / su, v = A.distanceTo(D) / sv;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c, ...a, ...c, ...d], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, u, 0, u, v, 0, 0, u, v, 0, v], 2));
    g.computeVertexNormals();
    let list = this.m.get(key); if (!list) this.m.set(key, (list = [])); list.push(g);
  }
  tri(key: string, a: V3, b: V3, c: V3, su = 3, sv = 3) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), C = new THREE.Vector3(...c);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, A.distanceTo(B) / su, 0, A.distanceTo(B) / su / 2, A.distanceTo(C) / sv], 2));
    g.computeVertexNormals();
    let list = this.m.get(key); if (!list) this.m.set(key, (list = [])); list.push(g);
  }
  build(parent: THREE.Object3D, mats: Record<string, THREE.Material>, cast: string[]) {
    for (const [k, list] of this.m) {
      const g = mergeGeometries(list, false);
      list.forEach((x) => x.dispose());
      if (!g) continue;
      const mesh = new THREE.Mesh(g, mats[k]);
      mesh.castShadow = cast.includes(k); mesh.receiveShadow = true;
      parent.add(mesh);
    }
  }
}

interface Rig {
  group: THREE.Group; tent: THREE.Group; grill: THREE.Group;
  flames: THREE.Mesh[]; glow: THREE.Sprite; glow2: THREE.Sprite;
  sparks: THREE.Points; spk: { p: Float32Array; v: Float32Array; age: Float32Array; life: Float32Array };
  smoke: { s: THREE.Sprite; age: number; life: number; src: 0 | 1 }[];
  phase: number; big: boolean;
}

export class DesertCamps {
  readonly list: DCamp[] = [];
  readonly main: DCamp = { x: CAMP.x, z: CAMP.z, yaw: CAMP.yaw };
  private readonly rigs: Rig[] = [];
  private readonly slot: number[] = [];
  private mainCamp: MainCamp; // AL BADAYER DESERT CAMP compound (mainCamp.ts)
  private readonly M: ReturnType<typeof DesertCamps.materials>;

  constructor(scene: THREE.Scene, private groundH: (x: number, z: number) => number) {
    this.M = DesertCamps.materials();
    for (let i = 0; i < MAX_DESERT_CAMPS; i++) { const r = this.buildRig(i, false); r.group.visible = false; scene.add(r.group); this.rigs.push(r); }
    this.mainCamp = buildMainCamp(Merge, this.M as unknown as Record<string, THREE.Material>);
    this.mainCamp.group.position.set(CAMP.x, CAMP.y, CAMP.z);
    this.mainCamp.group.rotation.y = CAMP.yaw;
    scene.add(this.mainCamp.group);
  }

  private static materials() {
    const woven = saduTex(), dark = woven.clone(); dark.needsUpdate = true; dark.repeat.set(1.6, 0.8);
    const cpt = carpetTex();
    const std = (color: number, rough = 0.95, extra: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: rough, ...extra });
    return {
      woven: new THREE.MeshStandardMaterial({ map: woven, roughness: 0.97, side: THREE.DoubleSide }),
      wall: new THREE.MeshStandardMaterial({ map: dark, roughness: 0.97, side: THREE.DoubleSide }),
      carpet: new THREE.MeshStandardMaterial({ map: cpt, roughness: 1 }),
      cu0: std(0x9a2a24), cu1: std(0xc98a2c), cu2: std(0x1f5a6e),
      wood: std(0x5a3b21), iron: std(0x23282e, 0.55, { metalness: 0.6 }), char: std(0x1b1410, 1),
      stone: std(0x9b9084, 1, { flatShading: true }), rope: std(0xd8c9a2, 1), brass: std(0xc9962e, 0.35, { metalness: 0.85 }),
      meat: std(0x6b2c1c, 0.8), camel: std(0xb98a58, 1, { flatShading: true }), cloth: std(0xe9dcc0, 1, { side: THREE.DoubleSide }),
      coals: new THREE.MeshStandardMaterial({ color: 0x3a0d04, emissive: 0xff4a10, emissiveIntensity: 1.6, roughness: 1 }),
      lantern: new THREE.MeshStandardMaterial({ color: 0x402008, emissive: 0xffa43a, emissiveIntensity: 1.2, roughness: 0.5 }),
      sign: new THREE.MeshStandardMaterial({ map: signTex('DESERT CAMP', 'OASIS · MAJLIS · BONFIRE'), roughness: 0.9, emissive: 0x5a3a1a, emissiveMap: signTex('DESERT CAMP', 'OASIS · MAJLIS · BONFIRE'), emissiveIntensity: 0.25 }),
    };
  }

  private tentParts(m: Merge, ox: number, oz: number, ry: number, w = 6.2, d = 4.4) {
    const hw = w / 2, hd = d / 2, he = 2.3, hr = 3.2, ov = 0.5;
    const rot = (x: number, z: number): V3 => [ox + x * Math.cos(ry) + z * Math.sin(ry), 0, oz - x * Math.sin(ry) + z * Math.cos(ry)];
    const P = (x: number, y: number, z: number): V3 => { const q = rot(x, z); return [q[0], y, q[2]]; };
    // roof slopes (sadu woven goat-hair), gable cloths
    m.quad('woven', P(-hw - ov, he - 0.1, -hd - 0.4), P(-hw - ov, he - 0.1, hd + 0.5), P(0, hr, hd + 0.5), P(0, hr, -hd - 0.4), 3, 3);
    m.quad('woven', P(hw + ov, he - 0.1, hd + 0.5), P(hw + ov, he - 0.1, -hd - 0.4), P(0, hr, -hd - 0.4), P(0, hr, hd + 0.5), 3, 3);
    m.tri('wall', P(-hw, he, -hd), P(hw, he, -hd), P(0, hr - 0.04, -hd));
    m.quad('wall', P(-hw, 0, -hd), P(hw, 0, -hd), P(hw, he, -hd), P(-hw, he, -hd), 4, 3); // back wall
    m.quad('wall', P(-hw, 0, hd * 0.25), P(-hw, 0, -hd), P(-hw, he, -hd), P(-hw, he, hd * 0.25), 4, 3); // side walls (front part rolled up)
    m.quad('wall', P(hw, 0, -hd), P(hw, 0, hd * 0.25), P(hw, he, hd * 0.25), P(hw, he, -hd), 4, 3);
    m.quad('cloth', P(-hw - ov, he - 0.1, hd + 0.5), P(hw + ov, he - 0.1, hd + 0.5), P(hw + ov, he - 0.52, hd + 0.5), P(-hw - ov, he - 0.52, hd + 0.5), 1.5, 1.5); // front valance
    // poles + ridge beam
    const pole = new THREE.CylinderGeometry(0.06, 0.07, 1, 7);
    for (const [x, z, h] of [[-hw, -hd, he], [hw, -hd, he], [-hw, hd, he], [hw, hd, he], [0, -hd, hr], [0, hd + 0.3, hr + 0.1]] as V3[]) {
      const q = rot(x, z); m.add('wood', pole.clone(), [q[0], h / 2, q[2]], [0, 0, 0], [1, h, 1]);
    }
    const beam = new THREE.BoxGeometry(w + 0.6, 0.1, 0.1);
    { const q = rot(0, hd); m.add('wood', beam.clone(), [q[0], he, q[2]], [0, ry, 0]); }
    // carpets, cushions, backrests, low table + dallah
    const cp = rot(0, 0.2);
    m.add('carpet', new THREE.PlaneGeometry(5.6, 3.6), [cp[0], 0.03, cp[2]], [-Math.PI / 2, ry, 0]);
    const cp2 = rot(0, hd + 2.2);
    m.add('carpet', new THREE.PlaneGeometry(3.8, 2.6), [cp2[0], 0.025, cp2[2]], [-Math.PI / 2, ry + 0.12, 0]);
    const cush = new THREE.BoxGeometry(0.95, 0.2, 0.8), back = new THREE.BoxGeometry(0.95, 0.52, 0.2);
    let ci = 0;
    for (let i = -2; i <= 2; i++) {
      const k = 'cu' + (ci++ % 3), q = rot(i * 1.05, -hd + 0.6), q2 = rot(i * 1.05, -hd + 0.14);
      m.add(k, cush.clone(), [q[0], 0.14, q[2]], [0, ry, 0]); m.add(k, back.clone(), [q2[0], 0.36, q2[2]], [0, ry, 0]);
    }
    for (const sx of [-1, 1]) for (let i = 0; i < 3; i++) {
      const k = 'cu' + (ci++ % 3), q = rot(sx * (hw - 0.6), -hd + 1.9 + i * 0.95);
      m.add(k, cush.clone(), [q[0], 0.14, q[2]], [0, ry + Math.PI / 2, 0]);
    }
    const tb = rot(0, -0.1);
    m.add('brass', new THREE.CylinderGeometry(0.5, 0.5, 0.04, 16), [tb[0], 0.32, tb[2]]);
    m.add('wood', new THREE.CylinderGeometry(0.08, 0.2, 0.3, 8), [tb[0], 0.15, tb[2]]);
    m.add('brass', new THREE.CylinderGeometry(0.07, 0.11, 0.26, 10), [tb[0] + 0.1, 0.47, tb[2]]);
    m.add('brass', new THREE.ConeGeometry(0.075, 0.16, 10), [tb[0] + 0.1, 0.68, tb[2]]);
    m.add('brass', new THREE.CylinderGeometry(0.015, 0.02, 0.22, 5), [tb[0] + 0.2, 0.55, tb[2]], [0, 0, -0.9]);
    for (let i = 0; i < 4; i++) m.add('cloth', new THREE.CylinderGeometry(0.03, 0.022, 0.05, 7), [tb[0] - 0.22 + i * 0.1, 0.37, tb[2] + 0.18]);
    // guy ropes + stakes
    for (const [x, z] of [[-hw - ov, -hd - 0.3], [hw + ov, -hd - 0.3], [-hw - ov, hd + 0.4], [hw + ov, hd + 0.4]]) {
      const a = rot(x, z), b = rot(x * 1.55, z * 1.35 + (z > 0 ? 0.4 : -0.4));
      const dx = b[0] - a[0], dz = b[2] - a[2], len = Math.hypot(dx, dz, he - 0.1);
      m.add('rope', new THREE.CylinderGeometry(0.01, 0.01, len, 4), [(a[0] + b[0]) / 2, (he - 0.1) / 2, (a[2] + b[2]) / 2], [Math.atan2(Math.hypot(dx, dz), he - 0.1), Math.atan2(dx, dz), 0]);
      m.add('wood', new THREE.CylinderGeometry(0.025, 0.025, 0.34, 5), [b[0], 0.1, b[2]], [0.3, 0, 0]);
    }
    return rot;
  }

  private buildRig(seed: number, big: boolean): Rig {
    const M = this.M, r = mulberry32(900 + seed * 17);
    const group = new THREE.Group();
    const mats = M as unknown as Record<string, THREE.Material>;
    const stat = new Merge();
    /* ---- fire ring, logs, seating ring */
    const pit = new THREE.Group(); group.add(pit);
    const stoneG = new THREE.IcosahedronGeometry(1, 0);
    for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2, s = 0.2 + r() * 0.08; stat.add('stone', stoneG.clone(), [Math.cos(a) * 0.78, 0.1, Math.sin(a) * 0.78], [r() * 3, r() * 6, r() * 3], [s * 1.3, s * 0.85, s]); }
    for (let i = 0; i < 5; i++) stat.add(i % 2 ? 'char' : 'wood', new THREE.CylinderGeometry(0.07, 0.085, 1.0, 7), [0, 0.14 + (i % 2) * 0.1, 0], [0.08 * (i - 2), (i / 5) * Math.PI + 0.3, Math.PI / 2]);
    stat.add('carpet', new THREE.CircleGeometry(3.5, 40), [0, 0.02, 0], [-Math.PI / 2, 0, 0]);
    for (let i = 0; i < 6; i++) {
      const a = Math.PI * 0.2 + (i / 5) * Math.PI * 1.1, k = 'cu' + (i % 3);
      stat.add(k, new THREE.BoxGeometry(0.9, 0.22, 0.75), [Math.cos(a) * 2.5, 0.14, Math.sin(a) * 2.5], [0, -a + Math.PI / 2, 0]);
    }
    // BBQ grill with glowing coals bed, skewers
    const grill = new THREE.Group(); grill.position.set(4.0, 0, 0.9); grill.rotation.y = -0.6; group.add(grill);
    const gm = new Merge();
    gm.add('iron', new THREE.BoxGeometry(1.1, 0.3, 0.6), [0, 0.82, 0]);
    for (let i = 0; i < 9; i++) gm.add('iron', new THREE.BoxGeometry(0.012, 0.012, 0.58), [-0.46 + i * 0.115, 1.0, 0]);
    for (const [x, z] of [[-0.48, -0.24], [0.48, -0.24], [-0.48, 0.24], [0.48, 0.24]]) gm.add('iron', new THREE.CylinderGeometry(0.025, 0.02, 0.7, 6), [x, 0.35, z]);
    for (let i = 0; i < 5; i++) gm.add('meat', new THREE.BoxGeometry(0.14, 0.05, 0.07), [-0.36 + i * 0.18, 1.04, (i % 2) * 0.1 - 0.05]);
    gm.add('wood', new THREE.BoxGeometry(0.5, 0.04, 0.3), [0.85, 0.82, 0]);
    gm.build(grill, mats, ['iron']);
    const bed = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.5), M.coals); bed.rotation.x = -Math.PI / 2; bed.position.y = 0.975; grill.add(bed);
    // coals + flames + glow
    const bedc = new THREE.Mesh(new THREE.CircleGeometry(0.46, 16), M.coals); bedc.rotation.x = -Math.PI / 2; bedc.position.y = 0.2; pit.add(bedc);
    const flames: THREE.Mesh[] = [];
    const defs: [number, number, number, number, number, number][] = [
      [0, 0, 0.34, 1.15, 0xff5a12, 0.8], [0.16, 0.09, 0.22, 0.85, 0xff8a1e, 0.85], [-0.14, -0.11, 0.24, 0.9, 0xff7014, 0.85],
      [0.06, -0.17, 0.17, 0.68, 0xffb02e, 0.9], [0, 0.02, 0.17, 0.7, 0xffe066, 0.95], [-0.2, 0.14, 0.15, 0.6, 0xff6a10, 0.8],
    ];
    for (const [x, z, rad, h, c, o] of defs) {
      const g = new THREE.ConeGeometry(rad, h, 8, 1, true); g.translate(0, h / 2, 0);
      const f = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
      f.position.set(x, 0.22, z); f.userData = { h, ph: r() * 6.28 }; pit.add(f); flames.push(f);
    }
    const mkGlow = (size: number, c: number) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: c, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, opacity: 0.5 }));
      s.scale.set(size, size, 1); s.position.y = 0.9; pit.add(s); return s;
    };
    const glow = mkGlow(8, 0xff8a2a), glow2 = mkGlow(2.6, 0xffd27a);
    // sparks
    const NS = 44, sp = new Float32Array(NS * 3), sv = new Float32Array(NS * 3), sa = new Float32Array(NS).fill(9), sl = new Float32Array(NS).fill(1);
    for (let i = 0; i < NS; i++) { sa[i] = r() * 2; sl[i] = 1 + r() * 1.6; }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    const sparks = new THREE.Points(sg, new THREE.PointsMaterial({ map: glowTex, color: 0xffa23a, size: 0.34, sizeAttenuation: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    sparks.frustumCulled = false; group.add(sparks);

    /* ---- the Majlis tent(s) behind the fire */
    const tent = new THREE.Group(); group.add(tent);
    const tm = new Merge();
    this.tentParts(tm, 0, -7.2, 0);
    if (big) {
      this.tentParts(tm, -11.5, -3.5, 0.9, 5.0, 3.6);
      this.tentParts(tm, 11.5, -5.5, -0.8, 5.0, 3.6);
    }
    tm.build(tent, mats, ['woven', 'wall', 'wood']);
    // hanging lanterns (emissive: lit at night) on the ridge pole + beside the fire
    for (const [x, y, z] of [[0, 2.3, -6.6], [-3.4, 1.7, 1.6], ...(big ? [[-11.5, 2.2, -2.3], [11.5, 2.2, -4.6]] : [])] as V3[]) {
      const lp = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.22, 5), M.iron); lp.position.set(x, y + 0.16, z); tent.add(lp);
      const lb = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), M.lantern); lb.position.set(x, y, z); tent.add(lb);
    }
    if (big) {
      // camels resting beside the tents + a welcome sign
      const cm = new Merge();
      const camel = (x: number, z: number, ry: number) => {
        const c = Math.cos(ry), s = Math.sin(ry), W = (lx: number, lz: number): V3 => [x + lx * c + lz * s, 0, z - lx * s + lz * c];
        const put = (g: THREE.BufferGeometry, lx: number, y: number, lz: number, rx = 0, rz = 0, sc: V3 = [1, 1, 1]) => { const w = W(lx, lz); cm.add('camel', g, [w[0], y, w[2]], [rx, ry, rz], sc); };
        put(new THREE.BoxGeometry(0.8, 0.75, 1.9), 0, 0.62, 0);
        put(new THREE.SphereGeometry(0.34, 8, 6), 0, 1.15, -0.1, 0, 0, [1, 1.1, 1.15]);
        put(new THREE.CylinderGeometry(0.15, 0.22, 1.2, 7), 0, 1.2, 1.1, 0.55);
        put(new THREE.BoxGeometry(0.28, 0.3, 0.55), 0, 1.78, 1.6, 0.25);
        for (const [lx, lz] of [[-0.3, 0.7], [0.3, 0.7], [-0.3, -0.7], [0.3, -0.7]]) put(new THREE.BoxGeometry(0.16, 0.38, 0.5), lx, 0.2, lz);
      };
      camel(-5.5, 6, 0.6); camel(-8, 4, 1.1); camel(8.5, 5.5, -0.9);
      cm.build(group, mats, ['camel']);
      const board = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.9, 0.08), M.sign); board.position.set(0, 2.0, 9.0); group.add(board);
      for (const sx of [-1.3, 1.3]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 2.4, 6), M.wood); p.position.set(sx, 1.2, 9.0); group.add(p); }
    }
    stat.build(group, mats, ['stone', 'wood', 'char']);

    // smoke puffs
    const smoke: Rig['smoke'] = [], st = smokeTex();
    for (let i = 0; i < 16; i++) {
      const src: 0 | 1 = i < 12 ? 0 : 1;
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: st, color: 0x9a948e, transparent: true, depthWrite: false, opacity: 0, fog: true }));
      s.renderOrder = 6; group.add(s);
      smoke.push({ s, age: r() * 3, life: 3 + r() * 1.8, src });
    }
    return { group, tent, grill, flames, glow, glow2, sparks, spk: { p: sp, v: sv, age: sa, life: sl }, smoke, phase: r() * 10, big };
  }

  private place(rig: Rig, c: DCamp) {
    const g0 = this.groundH(c.x, c.z);
    rig.group.position.set(c.x, g0, c.z);
    rig.group.rotation.y = c.yaw;
    const sy = Math.sin(c.yaw), cy = Math.cos(c.yaw);
    const w = (lx: number, lz: number) => [c.x + lx * cy + lz * sy, c.z - lx * sy + lz * cy];
    let lo = 1e9;
    for (const [ax, az] of [[-3, -9.4], [3, -9.4], [-3, -5], [3, -5], [0, -7.2], [0, -3]]) { const [px, pz] = w(ax, az); lo = Math.min(lo, this.groundH(px, pz)); }
    rig.tent.position.y = rig.big ? 0 : Math.min(lo, g0) - g0 - 0.02;
    const [gx, gz] = w(4.0, 0.9);
    rig.grill.position.y = this.groundH(gx, gz) - g0;
    rig.group.visible = true;
  }

  spawn(x: number, z: number, yaw: number): boolean {
    if (this.list.length >= MAX_DESERT_CAMPS) return false;
    const used = new Set(this.slot);
    let i = 0; while (used.has(i)) i++;
    const c: DCamp = { x, z, yaw };
    this.list.push(c); this.slot.push(i);
    this.place(this.rigs[i], c);
    return true;
  }
  remove(i: number) {
    if (i < 0 || i >= this.list.length) return;
    this.rigs[this.slot[i]].group.visible = false;
    this.list.splice(i, 1); this.slot.splice(i, 1);
  }
  nearest(x: number, z: number, r: number): number {
    let best = -1, bd = r;
    this.list.forEach((c, i) => { const d = Math.hypot(c.x - x, c.z - z); if (d < bd) { bd = d; best = i; } });
    return best;
  }
  nearMain(x: number, z: number, r = 16) { return Math.hypot(this.main.x - x, this.main.z - z) < r; }
  clear() { while (this.list.length) this.remove(0); }

  private animate(rig: Rig, dt: number, t: number, lamp: number) {
    const ph = rig.phase;
    const fl = 0.85 + 0.15 * Math.sin(t * 13 + ph) + 0.1 * Math.sin(t * 29 + ph * 2) + 0.07 * Math.sin(t * 47 + ph * 3);
    for (const f of rig.flames) {
      const u = f.userData as { h: number; ph: number };
      const k = 0.8 + 0.3 * Math.sin(t * (9 + u.ph) + u.ph * 3) * fl;
      f.scale.set(0.9 + 0.12 * Math.sin(t * 11 + u.ph), k * fl, 0.9 + 0.12 * Math.cos(t * 13 + u.ph));
      f.rotation.y = t * 1.3 + u.ph; f.rotation.z = 0.06 * Math.sin(t * 7 + u.ph * 2);
    }
    const dark = 0.35 + 0.65 * lamp;
    (rig.glow.material as THREE.SpriteMaterial).opacity = dark * 0.62 * fl;
    rig.glow.scale.setScalar(7 + 3 * lamp + fl);
    (rig.glow2.material as THREE.SpriteMaterial).opacity = (0.35 + 0.4 * lamp) * fl;
    // rising sparks
    const { p, v, age, life } = rig.spk;
    for (let i = 0; i < life.length; i++) {
      age[i] += dt;
      if (age[i] >= life[i]) {
        age[i] = 0; life[i] = 0.9 + Math.random() * 1.8;
        p[i * 3] = (Math.random() - 0.5) * 0.5; p[i * 3 + 1] = 0.5 + Math.random() * 0.3; p[i * 3 + 2] = (Math.random() - 0.5) * 0.5;
        v[i * 3] = (Math.random() - 0.5) * 0.7; v[i * 3 + 1] = 1.3 + Math.random() * 2.1; v[i * 3 + 2] = (Math.random() - 0.5) * 0.7;
      }
      v[i * 3] += (Math.random() - 0.5) * 2.4 * dt; v[i * 3 + 2] += (Math.random() - 0.5) * 2.4 * dt + 0.25 * dt; v[i * 3 + 1] *= 1 - 0.12 * dt;
      p[i * 3] += v[i * 3] * dt; p[i * 3 + 1] += v[i * 3 + 1] * dt; p[i * 3 + 2] += v[i * 3 + 2] * dt;
    }
    rig.sparks.geometry.attributes.position.needsUpdate = true;
    (rig.sparks.material as THREE.PointsMaterial).opacity = 0.65 + 0.35 * lamp;
    // smoke columns (bonfire + grill wisp)
    for (const s of rig.smoke) {
      s.age += dt;
      if (s.age >= s.life) { s.age = 0; s.life = 3 + Math.random() * 1.8; }
      const u = s.age / s.life, mat = s.s.material as THREE.SpriteMaterial;
      const bx = s.src === 0 ? 0 : 4.0 + Math.cos(0.6) * 0, bz = s.src === 0 ? 0 : 0.9;
      s.s.position.set(bx + 0.5 * u * u * 2.4 + Math.sin(t * 0.7 + u * 6 + ph) * 0.25 * u * 3, (s.src === 0 ? 1.0 : 1.2) + u * (s.src === 0 ? 5.5 : 3.2), bz + Math.cos(t * 0.5 + u * 5 + ph) * 0.2 * u * 3);
      const sc = (s.src === 0 ? 0.6 : 0.4) + u * (s.src === 0 ? 3.4 : 1.8);
      s.s.scale.set(sc, sc, 1);
      mat.opacity = Math.min(1, u * 6) * (1 - u) * (s.src === 0 ? 0.34 : 0.2);
    }
  }

  /** lamp: 0 (bright day) .. 1 (night); only rigs near the player are animated */
  update(dt: number, t: number, lamp: number, px: number, pz: number) {
    this.M.lantern.emissiveIntensity = 0.25 + lamp * 2.2;
    this.M.coals.emissiveIntensity = 1.2 + 0.7 * Math.sin(t * 9) * 0.5 + 0.4 * lamp;
    this.M.sign.emissiveIntensity = 0.15 + lamp * 0.6;
    const near = (c: DCamp) => Math.hypot(c.x - px, c.z - pz) < 320;
    this.list.forEach((c, i) => { const rig = this.rigs[this.slot[i]]; rig.group.visible = near(c) || Math.hypot(c.x - px, c.z - pz) < 700; if (near(c)) this.animate(rig, dt, t, lamp); });
    this.mainCamp.group.visible = Math.hypot(this.main.x - px, this.main.z - pz) < 1100;
    if (near(this.main)) this.mainCamp.update(dt, t, lamp);
  }

  dispose() { this.clear(); for (const r of this.rigs) r.group.removeFromParent(); this.mainCamp.group.removeFromParent(); }
}
