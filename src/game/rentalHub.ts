import * as THREE from 'three';
import type { Obstacle } from './city';
import { glowTex } from './shared';
import { makeCanvas } from './math';
import { HUB, yRoad, sdBox, pwAt } from './desertCore';
import { Bucket, M4, paint4, addWheel, build4x4, RENTALS, RENTAL_IDS, type Rental4x4 } from './rental4x4';

/**
 * DUNES 4X4 RENTALS: open-air showroom + tuning yard where the desert highway meets the dunes.
 * No PointLights: floodlights are emissive heads + additive glow sprites.
 */
export const RENTAL_BOOTH = { x: 728, z: 38 };
export const RENTAL_BAY = { x: 712, z: 29, yaw: -Math.PI / 2 };
export const nearRentalBooth = (x: number, z: number) => Math.hypot(x - RENTAL_BOOTH.x, z - RENTAL_BOOTH.z) < 11;

function textTex(text: string, sub: string, bg: string, fg: string, W = 1024, H = 192) {
  const c = makeCanvas(W, H), g = c.getContext('2d')!;
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  g.strokeStyle = fg; g.lineWidth = 8; g.strokeRect(8, 8, W - 16, H - 16);
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = fg;
  let fs = H * 0.42;
  g.font = `900 ${fs}px Orbitron, Arial, sans-serif`;
  while (g.measureText(text).width > W - 60 && fs > 20) { fs -= 3; g.font = `900 ${fs}px Orbitron, Arial, sans-serif`; }
  g.fillText(text, W / 2, H * 0.4);
  g.fillStyle = '#ffffff'; g.font = `700 ${H * 0.18}px Orbitron, Arial, sans-serif`;
  g.fillText(sub, W / 2, H * 0.76, W - 50);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

export class RentalHub {
  private group = new THREE.Group();
  private cars: Rental4x4[] = [];
  private signs: THREE.MeshStandardMaterial[] = [];
  private lampMat = new THREE.MeshStandardMaterial({ color: 0x333333, emissive: 0xfff0c8, emissiveIntensity: 0.1 });
  private glowMat = new THREE.SpriteMaterial({ map: glowTex, color: 0xffd79a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });

  constructor(scene: THREE.Scene, obstacles: Obstacle[]) {
    const group = this.group;
    group.name = 'rentalHub';
    scene.add(group);
    const b = new Bucket();
    const Y = (x: number) => yRoad(x);
    const solid = (cx: number, cz: number, hx: number, hz: number) =>
      obstacles.push({ minx: cx - hx, maxx: cx + hx, minz: cz - hz, maxz: cz + hz, sd: (x, z) => sdBox(x, z, cx, cz, hx, hz) });
    const sign = (tex: THREE.Texture, w: number, h: number, x: number, y: number, z: number, ry = 0) => {
      const m = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.25, roughness: 0.6 });
      this.signs.push(m);
      // readable from both faces
      for (const back of [0, Math.PI]) {
        const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
        p.rotation.y = ry + back;
        p.position.set(x + Math.sin(ry + back) * 0.07, y, z + Math.cos(ry + back) * 0.07);
        group.add(p);
      }
    };

    /* ---- compacted gravel pad following the road grade */
    {
      const z0 = pwAt(HUB.x0) - 1.5, w = HUB.x1 - HUB.x0, dp = HUB.z1 - z0;
      const g = new THREE.PlaneGeometry(w, dp, 45, 8);
      g.rotateX(-Math.PI / 2);
      g.translate(HUB.x0 + w / 2, 0, z0 + dp / 2);
      const p = g.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) p.setY(i, Y(p.getX(i)) + 0.008);
      g.computeVertexNormals();
      const pad = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xb08a5e, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
      pad.receiveShadow = true;
      group.add(pad);
    }

    /* ---- gate arch */
    const gateMat = M4.black;
    for (const x of [668, 704]) { b.box(0.5, 7.4, 0.5, gateMat, x, Y(x) + 3.7, 21); solid(x, 21, 0.3, 0.3); }
    b.box(36.5, 0.3, 0.4, gateMat, 686, Y(686) + 7.4, 21);
    sign(textTex('DUNES 4X4 RENTALS', 'LC200 · Y61 · Y62 · LC100 · PATHFINDER · HILUX', '#3a1d08', '#ffb347'), 17, 3.2, 686, Y(686) + 5.8, 21);

    /* ---- display row: 6 tuned 4x4s on timber plinths, noses to the highway */
    RENTAL_IDS.forEach((id, i) => {
      const x = 655 + i * 11.4, z = 56, y = Y(x);
      b.box(3.9, 0.12, 7.4, M4.clad, x, y + 0.06, z);
      b.box(4.1, 0.08, 7.6, M4.orange, x, y + 0.03, z);
      const car = build4x4(id, false);
      car.group.position.set(x, y + 0.12, z);
      group.add(car.group);
      this.cars.push(car);
      solid(x, z, 1.25, 2.8);
      const s = RENTALS[id];
      b.box(0.1, 1.1, 0.1, M4.black, x, y + 0.55, z - 5);
      sign(textTex(s.short, `RENT · ${s.price} CC`, '#10131c', '#ffd37a', 512, 192), 2.6, 0.98, x, y + 1.35, z - 5);
    });

    /* ---- rental booth */
    {
      const x = 733, z = 40, y = Y(x);
      const wall = paint4('#d9b98a');
      b.box(5, 3, 6, wall, x, y + 1.5, z);
      b.box(6.6, 0.22, 7.4, paint4('#7a2e14'), x - 0.4, y + 3.15, z);
      b.box(0.5, 0.12, 4.2, M4.clad, x - 2.7, y + 1.1, z);
      b.box(0.05, 1.3, 3.8, M4.glass, x - 2.53, y + 1.9, z);
      for (const dz of [-3.3, 3.3]) b.box(0.14, 3.1, 0.14, M4.black, x - 3.4, y + 1.55, z + dz);
      sign(textTex('RENTAL DESK', 'PRESS [E]', '#0c2a2a', '#5eead4', 512, 160), 4.4, 1.35, x - 3.75, y + 4, z, -Math.PI / 2);
      solid(x, z, 2.6, 3.1);
    }

    /* ---- tuning yard behind the showroom */
    {
      const y = Y(690);
      // workshop container
      b.box(12, 3.2, 3.4, paint4('#1f4e6b'), 662, y + 1.6, 91);
      for (let x = 656.5; x < 668; x += 0.7) b.box(0.12, 3, 0.08, M4.matte, x, y + 1.6, 89.28);
      sign(textTex('TUNING YARD', 'LIFT KITS · BEADLOCKS · 4L DIFF-LOCK', '#111111', '#fb923c'), 9, 1.7, 662, y + 4.2, 89.3, Math.PI);
      solid(662, 91, 6.1, 1.8);
      // shade canopy + service ramp
      for (const x of [682, 698]) for (const z of [78, 92]) { b.box(0.25, 4.2, 0.25, M4.gun, x, y + 2.1, z); solid(x, z, 0.2, 0.2); }
      b.box(17, 0.18, 15.5, paint4('#c2410c'), 690, y + 4.3, 85, 0.03);
      for (const x of [687.8, 692.2]) b.box(1, 0.16, 6, M4.gun, x, y + 0.45, 85, 0.13);
      solid(690, 85, 2.8, 3);
      // tool chest, compressor, fuel drums, recovery boards
      b.rbox(1.8, 1.2, 0.7, 0.06, M4.red, 697, y + 0.6, 90);
      b.disc(0.42, 1.4, M4.orange, 683.5, y + 0.55, 90.5, 'x');
      for (let i = 0; i < 5; i++) { b.add(new THREE.CylinderGeometry(0.42, 0.42, 1.2, 14), i % 2 ? M4.red : M4.gun, 708 + (i % 3) * 0.95, y + 0.6, 88 + Math.floor(i / 3) * 0.95); }
      solid(709, 88.5, 1.6, 1.1);
      for (let i = 0; i < 4; i++) b.rbox(0.32, 1.4, 0.08, 0.03, M4.orange, 716 + i * 0.45, y + 0.7, 92, -0.2);
      // spare balloon-tyre stacks
      const stack = new Bucket(); addWheel(stack, 0, 0, 0, 0.47, 1);
      const tmp = new THREE.Group(); stack.build(tmp);
      for (const [sx, sz, n] of [[673, 89, 4], [675, 90.5, 3], [722, 84, 4], [723.4, 85.2, 2]]) {
        for (let k = 0; k < n; k++) for (const m of tmp.children as THREE.Mesh[]) {
          const c = m.geometry.clone(); c.rotateZ(Math.PI / 2); b.add(c, m.material as THREE.Material, sx, y + 0.22 + k * 0.42, sz);
        }
        solid(sx, sz, 0.55, 0.55);
      }
      for (const m of tmp.children as THREE.Mesh[]) m.geometry.dispose();
    }

    /* ---- floodlights + bunting */
    for (const [x, z] of [[650, 40], [650, 76], [722, 62], [722, 94], [676, 70], [702, 70]]) {
      const y = Y(x);
      b.box(0.18, 6, 0.18, M4.gun, x, y + 3, z);
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.28, 0.45), this.lampMat);
      head.position.set(x, y + 6.1, z);
      group.add(head);
      const s = new THREE.Sprite(this.glowMat);
      s.position.set(x, y + 6.1, z); s.scale.setScalar(5);
      group.add(s);
      solid(x, z, 0.2, 0.2);
    }
    const flags = [M4.red, M4.gold, M4.orange, M4.clear];
    for (let x = 650, i = 0; x < 722; x += 1.5, i++) {
      const tri = new THREE.ConeGeometry(0.22, 0.45, 3);
      b.add(tri, flags[i % 4], x, Y(x) + 5.3 - Math.sin((((x - 650) % 24) / 24) * Math.PI) * 0.6, 70, Math.PI);
    }
    b.build(group);
  }

  update(px: number, pz: number, lamp: number, t: number) {
    const near = Math.hypot(px - HUB.x, pz - HUB.z) < 620;
    this.group.visible = near;
    if (!near) return;
    this.lampMat.emissiveIntensity = 0.12 + lamp * 3.6;
    this.glowMat.opacity = lamp * 0.8;
    for (const m of this.signs) m.emissiveIntensity = 0.2 + lamp * 0.55;
    if (Math.hypot(px - HUB.x, pz - HUB.z) < 200) this.cars.forEach((c, i) => c.whips.update(Math.sin(t * 1.3 + i) * 0.14, 0.08 + Math.sin(t * 0.9 + i * 2) * 0.08, t + i));
  }
}
