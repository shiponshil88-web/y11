import * as THREE from 'three';
import { glowTex } from './shared';
import { wrapAngle, clamp } from './math';
import { pavedDist, inDesert, CAMP, DX0, DX1, DZ } from './desertCore';

/**
 * ABU FANOUS, the wandering lantern of Gulf folklore. Walks the deep dunes between 21:00 and 04:00 and lures travellers away from the road.
 * Zero PointLights: emissive lantern + additive glow sprites + a fake light pool on the sand.
 */
export const ABU_REWARD = 100;
const KEY = 'dreamlifeAbuFanous';
const SPARKS = 240;

export interface AbuCtx { hour: number; px: number; pz: number; pSpeed: number; playing: boolean; groundH: (x: number, z: number) => number }
export type AbuEvent = null | { type: 'sighted' } | { type: 'vanished'; reward: number };

const okSpot = (x: number, z: number, road = 90) =>
  inDesert(x, z) && x > DX0 + 100 && x < DX1 - 60 && Math.abs(z) < DZ - 60 && pavedDist(x, z) > road && Math.hypot(x - CAMP.x, z - CAMP.z) > 180;

export class AbuFanous {
  private root = new THREE.Group();
  private figure = new THREE.Group();
  private lantern = new THREE.Group();
  private core: THREE.MeshBasicMaterial;
  private glow: THREE.SpriteMaterial;
  private halo: THREE.SpriteMaterial;
  private pool: THREE.Mesh;
  private sparks: THREE.Points;
  private sv = new Float32Array(SPARKS * 3);
  private state: 'away' | 'idle' | 'lure' | 'vanish' = 'away';
  private x = 2000; private z = -520; private heading = 0; private want = 0;
  private follow = 0; private t = 0; private clock = 0; private think = 0; private cooldown = 0; private relocate = 0;

  constructor(scene: THREE.Scene) {
    const cloak = new THREE.MeshStandardMaterial({ color: 0x0c0906, roughness: 1, side: THREE.DoubleSide });
    const trim = new THREE.MeshStandardMaterial({ color: 0x2a1c0e, roughness: 1 });
    const robe = new THREE.LatheGeometry([[0.78, 0], [0.62, 0.35], [0.45, 1.1], [0.38, 1.7], [0.42, 2.05], [0.18, 2.3], [0, 2.32]].map(([r, y]) => new THREE.Vector2(r, y)), 24);
    const p = robe.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) { // ragged folds
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x), k = 1 + Math.sin(a * 9) * 0.09 * (1 - y / 2.4);
      p.setXYZ(i, x * k, y < 0.05 ? y + Math.abs(Math.sin(a * 7)) * 0.2 : y, z * k);
    }
    robe.computeVertexNormals();
    const body = new THREE.Mesh(robe, cloak); body.castShadow = true;
    const hood = new THREE.Mesh(new THREE.SphereGeometry(0.34, 16, 12), cloak); hood.position.set(0, 2.45, 0); hood.scale.set(1, 1.15, 1.1);
    const face = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 10), new THREE.MeshBasicMaterial({ color: 0x000000 })); face.position.set(0, 2.42, -0.2);
    const agal = new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.04, 6, 18), trim); agal.rotation.x = Math.PI / 2; agal.position.y = 2.66;
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.15, 0.95, 8), cloak);
    arm.position.set(0.52, 1.75, -0.32); arm.rotation.set(1.05, 0, 0.55);
    this.figure.add(body, hood, face, agal, arm);

    const brass = new THREE.MeshStandardMaterial({ color: 0x6b4a14, roughness: 0.4, metalness: 0.7 });
    this.core = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 1.9, 0.55) }); // HDR -> bloom
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.26, 8), this.core);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.16, 8), brass); cap.position.y = 0.22;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.12, 0.07, 8), brass); base.position.y = -0.17;
    const ringM = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.015, 5, 10), brass); ringM.position.y = 0.36;
    this.lantern.add(core, cap, base, ringM);
    for (let i = 0; i < 4; i++) { const bar = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.32, 0.022), brass); const a = i * Math.PI / 2; bar.position.set(Math.cos(a) * 0.14, 0, Math.sin(a) * 0.14); this.lantern.add(bar); }
    const sm = (color: number) => new THREE.SpriteMaterial({ map: glowTex, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    this.glow = sm(0xffb23c); this.halo = sm(0xff8a1c);
    const s1 = new THREE.Sprite(this.glow); s1.scale.setScalar(1.6);
    const s2 = new THREE.Sprite(this.halo); s2.scale.setScalar(6.5);
    this.lantern.add(s1, s2);
    this.lantern.position.set(0.78, 1.45, -0.58);
    this.figure.add(this.lantern);
    this.pool = new THREE.Mesh(new THREE.PlaneGeometry(9, 9), new THREE.MeshBasicMaterial({ map: glowTex, color: 0xff9a2a, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }));
    this.pool.rotation.x = -Math.PI / 2;
    this.pool.position.set(0.6, 0.12, -0.5);
    this.root.add(this.figure, this.pool);
    this.root.scale.setScalar(1.12);
    this.root.visible = false;

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPARKS * 3), 3));
    this.sparks = new THREE.Points(g, new THREE.PointsMaterial({ map: glowTex, color: 0xffc44d, size: 0.55, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.sparks.frustumCulled = false;
    this.sparks.visible = false;
    scene.add(this.root, this.sparks);
  }

  private spawn(px: number, pz: number) {
    let best = -1, bx = 2000, bz = -520;
    if (inDesert(px, pz)) for (let i = 0; i < 28; i++) {
      const a = Math.random() * Math.PI * 2, r = 140 + Math.random() * 90, x = px + Math.cos(a) * r, z = pz + Math.sin(a) * r;
      if (!okSpot(x, z)) continue;
      const score = Math.min(pavedDist(x, z), 400) + Math.random() * 60;
      if (score > best) { best = score; bx = x; bz = z; }
    }
    this.x = bx; this.z = bz; this.follow = 0; this.state = 'idle';
    this.root.visible = true;
  }

  private burst(y: number) {
    const a = this.sparks.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < SPARKS; i++) {
      const th = Math.random() * 6.283, r = Math.random() * 0.6;
      a.setXYZ(i, this.x + Math.cos(th) * r, y + Math.random() * 2.6, this.z + Math.sin(th) * r);
      const sp = 0.5 + Math.random() * 3;
      this.sv[i * 3] = Math.cos(th) * sp; this.sv[i * 3 + 1] = 0.5 + Math.random() * 3; this.sv[i * 3 + 2] = Math.sin(th) * sp;
    }
    a.needsUpdate = true;
    this.sparks.visible = true;
  }

  update(dt: number, c: AbuCtx): AbuEvent {
    this.clock += dt;
    this.cooldown = Math.max(0, this.cooldown - dt);
    const night = c.hour >= 21 || c.hour < 4;
    let ev: AbuEvent = null;

    if (this.state === 'vanish') {
      this.t += dt;
      const a = this.sparks.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < SPARKS; i++) {
        this.sv[i * 3 + 1] += (0.6 - this.sv[i * 3 + 1] * 0.4) * dt;
        this.sv[i * 3] *= 1 - 0.7 * dt; this.sv[i * 3 + 2] *= 1 - 0.7 * dt;
        a.setXYZ(i, a.getX(i) + (this.sv[i * 3] + Math.sin(this.clock * 2 + i) * 0.5) * dt, a.getY(i) + this.sv[i * 3 + 1] * dt, a.getZ(i) + this.sv[i * 3 + 2] * dt);
      }
      a.needsUpdate = true;
      (this.sparks.material as THREE.PointsMaterial).opacity = clamp(1 - this.t / 4.5, 0, 1);
      if (this.t > 4.5) { this.state = 'away'; this.sparks.visible = false; }
      return null;
    }
    if (!night || !c.playing) {
      this.state = 'away'; this.root.visible = false;
      return null;
    }
    if (this.state === 'away') {
      if (this.cooldown <= 0) this.spawn(c.px, c.pz);
      return null;
    }

    let dx = this.x - c.px, dz = this.z - c.pz;
    const d = Math.hypot(dx, dz) || 1;
    dx /= d; dz /= d;
    let speed = 0;

    if (this.state === 'idle') {
      this.relocate -= dt;
      if (d > 420 && this.relocate <= 0 && inDesert(c.px, c.pz)) { this.relocate = 6; this.spawn(c.px, c.pz); }
      this.heading = Math.atan2(dx, dz); // faces the traveller
      if (d < 120) { this.state = 'lure'; this.think = 0; this.want = Math.atan2(-dx, -dz); ev = { type: 'sighted' }; }
    } else {
      // keep 35..50 m ahead of the traveller
      const retreat = d < 44;
      if (retreat) speed = Math.min(23, 3 + (44 - d) * 1.9);
      else if (d > 50) speed = -Math.min(9, (d - 50) * 0.35);
      this.think -= dt;
      if (this.think <= 0) {
        this.think = 0.5;
        const away = Math.atan2(-dx, -dz), here = pavedDist(this.x, this.z), hh = c.groundH(this.x, this.z);
        let best = -1e9;
        for (let k = -5; k <= 5; k++) {
          const a = away + k * 0.33, nx = this.x - Math.sin(a) * 28, nz = this.z - Math.cos(a) * 28;
          const score = Math.cos(k * 0.33) * 2 + (okSpot(nx, nz, 40) ? 0 : -6) + clamp((pavedDist(nx, nz) - here) / 28, -1, 1) * 1.3 + clamp((c.groundH(nx, nz) - hh) / 6, -1, 1) * 0.7;
          if (score > best) { best = score; this.want = a; }
        }
      }
      this.heading += wrapAngle((retreat ? this.want : Math.atan2(dx, dz)) - this.heading) * (1 - Math.exp(-dt * 3));
      if (speed !== 0) {
        const nx = speed > 0 ? this.x - Math.sin(this.want) * speed * dt : this.x + dx * speed * dt;
        const nz = speed > 0 ? this.z - Math.cos(this.want) * speed * dt : this.z + dz * speed * dt;
        if (okSpot(nx, nz, 30)) { this.x = nx; this.z = nz; }
      }
      if (d < 70 && c.pSpeed > 1.2) this.follow += dt;
      if (this.follow >= 15 || d < 18) {
        let reward = 0;
        try { if (!localStorage.getItem(KEY)) { reward = ABU_REWARD; localStorage.setItem(KEY, '1'); } } catch { reward = ABU_REWARD; }
        this.burst(c.groundH(this.x, this.z) + 0.2);
        this.state = 'vanish'; this.t = 0; this.cooldown = 240;
        this.root.visible = false;
        return { type: 'vanished', reward };
      }
      if (d > 180) { this.state = 'idle'; this.follow = 0; }
    }

    const fl = 1 + 0.16 * Math.sin(this.clock * 11) + 0.1 * Math.sin(this.clock * 23.7) + 0.06 * Math.sin(this.clock * 41);
    this.core.color.setRGB(3.2 * fl, 1.9 * fl, 0.55 * fl);
    this.glow.opacity = clamp(0.8 * fl, 0, 1);
    this.halo.opacity = 0.34 * fl;
    (this.pool.material as THREE.MeshBasicMaterial).opacity = 0.26 * fl;
    this.root.position.set(this.x, c.groundH(this.x, this.z) + 0.15 + Math.sin(this.clock * 1.7) * 0.12, this.z);
    this.root.rotation.y = this.heading;
    this.figure.rotation.x = -Math.min(Math.abs(speed) / 23, 1) * 0.16;
    this.lantern.rotation.z = Math.sin(this.clock * 2.3) * 0.14;
    return ev;
  }
}
