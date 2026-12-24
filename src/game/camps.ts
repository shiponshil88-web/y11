import * as THREE from 'three';
import { glowTex } from './shared';
import { makeCanvas, mulberry32 } from './math';

/**
 * Player CAMPSITES ("Pitch Camp & Light Fire", G): a canvas tent, a stone fire ring with flickering flames + rising smoke and a portable BBQ grill.
 * Three rigs are pre-built and recycled (max 3 active camps). Fire light = emissive materials + a warm additive glow sprite — no PointLights.
 */
export const MAX_CAMPS = 3;
export interface Camp { x: number; z: number; yaw: number }

let smokeTexture: THREE.Texture | null = null;
function smokeTex() {
  if (smokeTexture) return smokeTexture;
  const S = 64, c = makeCanvas(S, S), g = c.getContext('2d')!;
  const gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  gr.addColorStop(0, 'rgba(210,205,200,0.9)'); gr.addColorStop(0.5, 'rgba(170,165,160,0.45)'); gr.addColorStop(1, 'rgba(140,135,130,0)');
  g.fillStyle = gr; g.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return (smokeTexture = t);
}
function canvasTentTex() {
  const S = 256, c = makeCanvas(S, S), g = c.getContext('2d')!, r = mulberry32(555);
  g.fillStyle = '#c9b78e'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 2600; i++) { const v = 150 + r() * 70; g.fillStyle = `rgba(${v},${v - 14},${v - 52},0.18)`; g.fillRect(r() * S, r() * S, 1 + r() * 3, 1); }
  for (let i = 0; i < 2600; i++) { const v = 130 + r() * 70; g.fillStyle = `rgba(${v},${v - 14},${v - 52},0.14)`; g.fillRect(r() * S, r() * S, 1, 1 + r() * 3); }
  g.strokeStyle = 'rgba(90,70,40,.35)'; g.lineWidth = 2;
  for (let x = 0; x <= S; x += 64) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, S); g.stroke(); } // panel seams
  g.fillStyle = 'rgba(140,60,40,.85)'; g.fillRect(0, S * 0.84, S, S * 0.05); // terracotta trim stripe
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

interface Rig {
  group: THREE.Group;
  tent: THREE.Group;
  grill: THREE.Group;
  flames: THREE.Mesh[];
  coals: THREE.MeshStandardMaterial;
  glow: THREE.Sprite;
  glow2: THREE.Sprite;
  smoke: { s: THREE.Sprite; age: number; life: number; x: number; z: number; vx: number; vz: number; src: 0 | 1 }[];
  lantern: THREE.MeshStandardMaterial;
  phase: number;
}

export class Camps {
  readonly list: Camp[] = [];
  private readonly rigs: Rig[] = [];
  private readonly slot: number[] = []; // list index -> rig index

  constructor(scene: THREE.Scene, private groundH: (x: number, z: number) => number) {
    const mats = Camps.materials();
    for (let i = 0; i < MAX_CAMPS; i++) { const r = Camps.buildRig(mats, i); r.group.visible = false; scene.add(r.group); this.rigs.push(r); }
  }

  private static materials() {
    return {
      canvas: new THREE.MeshStandardMaterial({ map: canvasTentTex(), roughness: 0.95, side: THREE.DoubleSide }),
      door: new THREE.MeshStandardMaterial({ color: 0x15100c, roughness: 1, side: THREE.DoubleSide }),
      floor: new THREE.MeshStandardMaterial({ color: 0x4d4a2e, roughness: 1 }),
      wood: new THREE.MeshStandardMaterial({ color: 0x5a3b21, roughness: 0.95 }),
      char: new THREE.MeshStandardMaterial({ color: 0x1b1410, roughness: 1 }),
      stone: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true }),
      iron: new THREE.MeshStandardMaterial({ color: 0x23282e, roughness: 0.55, metalness: 0.6 }),
      rope: new THREE.MeshStandardMaterial({ color: 0xd8c9a2, roughness: 1 }),
      ash: new THREE.MeshStandardMaterial({ color: 0x2c2724, roughness: 1 }),
    };
  }

  private static buildRig(m: ReturnType<typeof Camps.materials>, seed: number): Rig {
    const group = new THREE.Group();
    const r = mulberry32(900 + seed * 13);

    /* ---- fire pit: ash bed, ring of stones, crossed logs, embers, flames */
    const pit = new THREE.Group(); group.add(pit);
    const ash = new THREE.Mesh(new THREE.CircleGeometry(0.62, 20), m.ash); ash.rotation.x = -Math.PI / 2; ash.position.y = 0.03; pit.add(ash);
    const stoneGeo = new THREE.IcosahedronGeometry(1, 0);
    const N = 12, stones = new THREE.InstancedMesh(stoneGeo, m.stone, N), mt = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), pv = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2, s = 0.2 + r() * 0.08;
      q.setFromEuler(e.set(r() * 3, r() * 6, r() * 3));
      stones.setMatrixAt(i, mt.compose(pv.set(Math.cos(a) * 0.72, 0.1, Math.sin(a) * 0.72), q, sc.set(s * 1.3, s * 0.85, s)));
      const v = 0.45 + r() * 0.3; col.setRGB(v, v * 0.96, v * 0.9); stones.setColorAt(i, col);
    }
    stones.castShadow = true; pit.add(stones);
    const logGeo = new THREE.CylinderGeometry(0.07, 0.085, 0.95, 7); logGeo.rotateZ(Math.PI / 2);
    for (let i = 0; i < 4; i++) {
      const lg = new THREE.Mesh(logGeo, i % 2 ? m.char : m.wood);
      lg.position.set(0, 0.12 + (i % 2) * 0.1, 0); lg.rotation.y = (i / 4) * Math.PI + 0.3; lg.rotation.z = 0.08 * (i - 1.5); lg.castShadow = true; pit.add(lg);
    }
    const coals = new THREE.MeshStandardMaterial({ color: 0x3a0d04, emissive: 0xff4a10, emissiveIntensity: 1.6, roughness: 1 });
    const bed = new THREE.Mesh(new THREE.CircleGeometry(0.42, 16), coals); bed.rotation.x = -Math.PI / 2; bed.position.y = 0.2; pit.add(bed);
    const flames: THREE.Mesh[] = [];
    const flameDefs: [number, number, number, number, number, number][] = [ // x, z, radius, height, colour, opacity
      [0, 0, 0.3, 1.0, 0xff5a12, 0.8], [0.14, 0.08, 0.2, 0.75, 0xff8a1e, 0.85], [-0.13, -0.1, 0.22, 0.8, 0xff7014, 0.85],
      [0.05, -0.15, 0.15, 0.6, 0xffb02e, 0.9], [0, 0.02, 0.15, 0.62, 0xffe066, 0.95],
    ];
    for (const [x, z, rad, h, c, o] of flameDefs) {
      const g = new THREE.ConeGeometry(rad, h, 8, 1, true); g.translate(0, h / 2, 0);
      const f = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
      f.position.set(x, 0.22, z); f.userData = { h, ph: r() * 6.28, x, z }; pit.add(f); flames.push(f);
    }
    const mkGlow = (size: number, c: number) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: c, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, opacity: 0.5 }));
      s.scale.set(size, size, 1); s.position.y = 0.8; pit.add(s); return s;
    };
    const glow = mkGlow(6.5, 0xff8a2a), glow2 = mkGlow(2.2, 0xffd27a);
    // log seats
    for (const [x, z, ry] of [[-1.6, 0.9, 0.5], [1.5, 1.2, -0.4]] as [number, number, number][]) {
      const lg = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 1.5, 8), m.wood); lg.rotation.z = Math.PI / 2; lg.rotation.y = ry;
      lg.position.set(x, 0.17, z); lg.castShadow = true; pit.add(lg);
    }

    /* ---- canvas A-frame tent behind the fire (door towards the fire) */
    const tent = new THREE.Group(); tent.position.set(0, 0, -4.0); group.add(tent);
    {
      const w = 1.4, l = 1.7, h = 1.75;
      const P = (x: number, y: number, z: number) => [x, y, z];
      const tri = (a: number[], b: number[], c: number[], uv: number[]) => ({ p: [...a, ...b, ...c], uv });
      const quad = (a: number[], b: number[], c: number[], d: number[]) => ({ p: [...a, ...b, ...c, ...a, ...c, ...d], uv: [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1] });
      const parts = [
        quad(P(-w, 0, l), P(-w, 0, -l), P(0, h, -l), P(0, h, l)), // left slope
        quad(P(w, 0, -l), P(w, 0, l), P(0, h, l), P(0, h, -l)), // right slope
        tri(P(-w, 0, -l), P(w, 0, -l), P(0, h, -l), [0, 0, 1, 0, 0.5, 1]), // back wall
      ];
      const pos: number[] = [], uv: number[] = [];
      parts.forEach((pp) => { pos.push(...pp.p); uv.push(...pp.uv); });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals();
      const body = new THREE.Mesh(g, m.canvas); body.castShadow = true; tent.add(body);
      // front: two tied-back flaps + the dark doorway
      const front = new THREE.BufferGeometry();
      front.setAttribute('position', new THREE.Float32BufferAttribute([-w, 0, l, -0.02, 0, l, 0, h, l, w, 0, l, 0.02, 0, l, 0, h, l], 3));
      front.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 0.5, 0, 0.5, 1, 1, 0, 0.5, 0, 0.5, 1], 2)); front.computeVertexNormals();
      tent.add(new THREE.Mesh(front, m.canvas));
      const door = new THREE.BufferGeometry();
      door.setAttribute('position', new THREE.Float32BufferAttribute([-0.55, 0, l - 0.02, 0.55, 0, l - 0.02, 0, 1.3, l - 0.02], 3)); door.computeVertexNormals();
      tent.add(new THREE.Mesh(door, m.door));
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(w * 2, l * 2), m.floor); floor.rotation.x = -Math.PI / 2; floor.position.y = 0.04; tent.add(floor);
      // front pole, ridge cap, stakes + guy ropes
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, h + 0.35, 6), m.wood); pole.position.set(0, (h + 0.35) / 2, l + 0.04); tent.add(pole);
      for (const [sx, sz] of [[-1, 1], [1, 1], [-1, -1], [1, -1]] as [number, number][]) {
        const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 1.2, 4), m.rope);
        rope.position.set(sx * (w + 0.55), 0.45, sz * (l + 0.5)); rope.rotation.set(sz * 0.7, 0, -sx * 0.7); tent.add(rope);
        const stake = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.3, 5), m.wood); stake.position.set(sx * (w + 1.0), 0.1, sz * (l + 0.95)); stake.rotation.z = -sx * 0.4; tent.add(stake);
      }
    }
    const lantern = new THREE.MeshStandardMaterial({ color: 0x402008, emissive: 0xffa43a, emissiveIntensity: 1.2, roughness: 0.5 });
    {
      const lp = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.2, 5), m.iron); lp.position.set(0.9, 1.65, 1.85); tent.add(lp);
      const lb = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), lantern); lb.position.set(0.9, 1.5, 1.85); tent.add(lb);
    }

    /* ---- portable BBQ grill (kettle-style box) with glowing coals and its own smoke */
    const grill = new THREE.Group(); grill.position.set(2.7, 0, -0.4); grill.rotation.y = -0.5; group.add(grill);
    {
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.3, 0.55), m.iron); body.position.y = 0.82; body.castShadow = true; grill.add(body);
      const bed = new THREE.Mesh(new THREE.PlaneGeometry(0.85, 0.45), coals); bed.rotation.x = -Math.PI / 2; bed.position.y = 0.975; grill.add(bed);
      for (let i = 0; i < 8; i++) { const bar = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.012, 0.52), m.iron); bar.position.set(-0.38 + i * 0.109, 1.0, 0); grill.add(bar); }
      for (const [x, z] of [[-0.4, -0.22], [0.4, -0.22], [-0.4, 0.22], [0.4, 0.22]]) { const lg = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.02, 0.7, 6), m.iron); lg.position.set(x, 0.35, z); grill.add(lg); }
      const lid = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.04, 0.16), m.iron); lid.position.set(0, 1.1, -0.34); lid.rotation.x = -0.9; grill.add(lid);
      const shelf = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.04, 0.3), m.wood); shelf.position.set(0.75, 0.82, 0); grill.add(shelf);
    }

    /* ---- smoke puffs (campfire column + a thin wisp from the grill) */
    const smoke: Rig['smoke'] = [];
    const st = smokeTex();
    for (let i = 0; i < 17; i++) {
      const src: 0 | 1 = i < 12 ? 0 : 1;
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: st, color: 0x9a948e, transparent: true, depthWrite: false, opacity: 0, fog: true }));
      s.renderOrder = 6; group.add(s);
      smoke.push({ s, age: r() * 3, life: 3 + r() * 1.6, x: 0, z: 0, vx: 0, vz: 0, src });
    }
    return { group, tent, grill, flames, coals, glow, glow2, smoke, lantern, phase: r() * 10 };
  }

  /** world-space forward of the camp = the player's heading; the camp's local -z is "ahead" */
  place(rigIdx: number, c: Camp) {
    const rig = this.rigs[rigIdx];
    const g0 = this.groundH(c.x, c.z);
    rig.group.position.set(c.x, g0, c.z);
    rig.group.rotation.y = c.yaw;
    const sy = Math.sin(c.yaw), cy = Math.cos(c.yaw);
    const w = (lx: number, lz: number) => [c.x + lx * cy + lz * sy, c.z - lx * sy + lz * cy];
    const [tx, tz] = w(0, -4.0);
    let lo = 1e9;
    for (const [ax, az] of [[-1.4, -1.7], [1.4, -1.7], [-1.4, 1.7], [1.4, 1.7], [0, 0]]) { const [px, pz] = w(ax, -4.0 + az); lo = Math.min(lo, this.groundH(px, pz)); }
    rig.tent.position.set(0, Math.min(lo, this.groundH(tx, tz)) - g0 - 0.02, -4.0);
    const [gx, gz] = w(2.7, -0.4);
    rig.grill.position.y = this.groundH(gx, gz) - g0;
    rig.group.visible = true;
  }

  /** pitch a camp in front of the player; returns false when 3 camps are already up */
  spawn(x: number, z: number, yaw: number): boolean {
    if (this.list.length >= MAX_CAMPS) return false;
    const used = new Set(this.slot);
    let rigIdx = 0;
    while (used.has(rigIdx)) rigIdx++;
    const c: Camp = { x, z, yaw };
    this.list.push(c); this.slot.push(rigIdx);
    this.place(rigIdx, c);
    return true;
  }
  remove(i: number) {
    if (i < 0 || i >= this.list.length) return;
    this.rigs[this.slot[i]].group.visible = false;
    this.list.splice(i, 1); this.slot.splice(i, 1);
  }
  /** index of the camp whose fire is within `r` metres, else -1 */
  nearest(x: number, z: number, r: number): number {
    let best = -1, bd = r;
    this.list.forEach((c, i) => { const d = Math.hypot(c.x - x, c.z - z); if (d < bd) { bd = d; best = i; } });
    return best;
  }
  clear() { while (this.list.length) this.remove(0); }

  /** lamp: 0 (bright day) .. 1 (night): the fire glow grows with the dark */
  update(dt: number, t: number, lamp: number) {
    this.list.forEach((_, li) => {
      const rig = this.rigs[this.slot[li]], ph = rig.phase;
      const fl = 0.85 + 0.15 * Math.sin(t * 13 + ph) + 0.1 * Math.sin(t * 29 + ph * 2) + 0.07 * Math.sin(t * 47 + ph * 3);
      for (const f of rig.flames) {
        const u = f.userData as { h: number; ph: number; x: number; z: number };
        const k = 0.78 + 0.32 * Math.sin(t * 9.5 + u.ph) + 0.18 * Math.sin(t * 21 + u.ph * 2.3);
        f.scale.set(0.9 + 0.2 * Math.sin(t * 7 + u.ph * 1.7), k, 0.9 + 0.2 * Math.cos(t * 8 + u.ph));
        f.position.x = u.x + 0.03 * Math.sin(t * 6 + u.ph); f.position.z = u.z + 0.03 * Math.cos(t * 5.3 + u.ph);
        f.rotation.y += dt * 1.5;
      }
      const base = 0.28 + 0.62 * lamp;
      (rig.glow.material as THREE.SpriteMaterial).opacity = base * fl;
      (rig.glow2.material as THREE.SpriteMaterial).opacity = (0.35 + 0.4 * lamp) * fl;
      rig.glow.scale.setScalar(5.5 + 3 * lamp + 0.4 * fl);
      rig.coals.emissiveIntensity = 1.2 + 0.7 * fl;
      rig.lantern.emissiveIntensity = 0.7 + 1.1 * lamp;
      // smoke
      for (const p of rig.smoke) {
        p.age += dt;
        if (p.age >= p.life) {
          p.age = 0; p.life = p.src ? 2.2 + Math.random() * 1.0 : 3 + Math.random() * 1.8;
          const ox = p.src ? 2.7 : 0, oz = p.src ? -0.4 : 0;
          p.x = ox + (Math.random() - 0.5) * 0.3; p.z = oz + (Math.random() - 0.5) * 0.3;
          p.vx = (Math.random() - 0.5) * 0.25 + 0.12; p.vz = (Math.random() - 0.5) * 0.25;
        }
        const u = p.age / p.life;
        const h = (p.src ? 1.05 : 0.5) + u * (p.src ? 2.6 : 5.2);
        const wx = p.x + p.vx * p.age * 2.4 + Math.sin(t * 0.8 + p.life * 3) * 0.15 * u * 3, wz = p.z + p.vz * p.age * 2.4;
        p.s.position.set(wx, h, wz);
        const sz = (p.src ? 0.45 : 0.7) + u * (p.src ? 1.6 : 3.0);
        p.s.scale.set(sz, sz, 1);
        (p.s.material as THREE.SpriteMaterial).opacity = Math.min(1, u * 8) * (1 - u) * (p.src ? 0.28 : 0.42);
        (p.s.material as THREE.SpriteMaterial).color.setScalar(0.52 - 0.22 * lamp + 0.1 * u);
      }
    });
  }
}
