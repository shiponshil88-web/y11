import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CV, CHAMBERS, depthIn, floorY, gapAt, ceilYAt, inCaveBox, DOME_POLY, vnoise } from './caveField';
import { clamp, lerp, makeCanvas, mulberry32, rr, type Rng } from './math';
import { sdPoly } from './geom';
import { glowTex } from './shared';
import { economy, MINE_REWARD } from './economy';
import { attachToHand, poseArm, buildViewPick, SWING_TIME, HIT_AT } from './pickaxe';
import type { Human } from './people';

/**
 * BONNIE'S PUH: a pink, curved cave entrance on the outer edge of the west beach that slopes down into an underground
 * cave of brown rock laced with glowing pink mineral veins.  Players can equip a pickaxe inside and mine the glowing
 * walls: every swing that lands on a vein pays +10 CC.
 */

interface Obs { minx: number; maxx: number; minz: number; maxz: number; sd: (x: number, z: number) => number }

export interface MineEvent { reward: number; hit: boolean; depleted: boolean; x: number; y: number; z: number; msg?: string }

interface OreNode {
  p: THREE.Vector3; // where the blade lands
  hp: number; regrow: number; phase: number; wob: number;
  group: THREE.Group; mat: THREE.MeshBasicMaterial; glow: THREE.Sprite;
}

export interface Cave {
  group: THREE.Group;
  state: { inside: boolean; equipped: boolean; light: number; swing: number };
  /** sand cut-out (R8 texture: value > 0.5 where the cave roof stands above the ground and the floor is below it) */
  hole: { tex: THREE.DataTexture; rect: [number, number, number, number] };
  /** palms / beach props are not placed on top of the entrance */
  nearSite: (x: number, z: number) => boolean;
  groundH: (x: number, z: number) => number | null;
  ceilH: (x: number, z: number) => number;
  setEnv: (lamp: number, neon: number) => void;
  update: (dt: number, t: number) => void;
  /** feed the walker's position each frame (decides underground state, auto-stow, light level) */
  track: (onFoot: boolean, x: number, y: number, z: number, yaw: number, fpv: boolean) => void;
  toggleEquip: () => string;
  /** returns the yaw to face (or null) and a message when the swing could not start */
  swing: () => { started: boolean; faceYaw: number | null; msg?: string };
  poseWalker: (h: Human, fpv: boolean) => void;
  attach: (h: Human, camera: THREE.Camera) => void;
  hint: () => { text: string; tone: 'info' | 'mine' | 'warn' } | null;
  zone: (x: number, z: number) => 'cave' | 'entrance' | null;
  reset: () => void;
  onMine: ((e: MineEvent) => void) | null;
  onNotice: ((m: string) => void) | null;
  map: { x: number; z: number; name: string };
}

const { ox, oz } = CV;
const PINK = new THREE.Color(1.0, 0.27, 0.62);

/* ------------------------------------------------------------------ textures */
function rockTexture() {
  const S = 256, c = makeCanvas(S, S), g = c.getContext('2d')!;
  const r = mulberry32(4242);
  g.fillStyle = '#b8a595';
  g.fillRect(0, 0, S, S);
  for (let k = 0; k < 900; k++) { // mottled strata
    const v = 120 + Math.floor(r() * 110);
    g.fillStyle = `rgba(${v},${Math.floor(v * 0.82)},${Math.floor(v * 0.7)},${0.12 + r() * 0.18})`;
    const w = 6 + r() * 34, h = 3 + r() * 14;
    g.fillRect(r() * S, r() * S, w, h);
  }
  g.lineWidth = 1.4;
  for (let k = 0; k < 34; k++) { // cracks
    g.strokeStyle = `rgba(40,22,20,${0.2 + r() * 0.3})`;
    g.beginPath();
    let x = r() * S, y = r() * S;
    g.moveTo(x, y);
    for (let s = 0; s < 6; s++) { x += (r() - 0.5) * 36; y += (r() - 0.5) * 36; g.lineTo(x, y); }
    g.stroke();
  }
  for (let k = 0; k < 2200; k++) { // grit
    const v = r() < 0.5 ? 40 : 230;
    g.fillStyle = `rgba(${v},${v - 10},${v - 20},${0.1 + r() * 0.25})`;
    g.fillRect(r() * S, r() * S, 1.2, 1.2);
  }
  for (let k = 0; k < 40; k++) { // faint pink flecks in the stone
    g.fillStyle = `rgba(255,110,190,${0.12 + r() * 0.25})`;
    g.fillRect(r() * S, r() * S, 1.5 + r() * 2, 1.5 + r() * 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function signTexture() {
  const W = 1024, H = 256, c = makeCanvas(W, H), g = c.getContext('2d')!;
  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#4a0d37'); bg.addColorStop(1, '#27051f');
  g.fillStyle = bg;
  g.beginPath(); g.roundRect(6, 6, W - 12, H - 12, 46); g.fill();
  g.lineWidth = 10; g.strokeStyle = '#ff7ac8'; g.shadowColor = '#ff2fa0'; g.shadowBlur = 24;
  g.beginPath(); g.roundRect(14, 14, W - 28, H - 28, 40); g.stroke();
  g.shadowBlur = 30; g.fillStyle = '#ffd6ef';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = '900 112px Orbitron, Arial Black, sans-serif';
  g.fillText("BONNIE'S PUH", W / 2, H / 2 - 22);
  g.shadowBlur = 12; g.fillStyle = '#ff9fd8';
  g.font = '700 34px Orbitron, Arial, sans-serif';
  g.fillText('MINE THE GLOW  ·  EARN CC', W / 2, H / 2 + 76);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/* ------------------------------------------------------------------ build */
export function buildCave(root: THREE.Group, obstacles: Obs[]): Cave {
  const rng: Rng = mulberry32(90210);
  const group = new THREE.Group();
  root.add(group);
  const state = { inside: false, equipped: false, light: 0, swing: -1 };
  // materials that setEnv / update animate (assigned while building)
  let extMat!: THREE.MeshStandardMaterial;
  let veinMat: THREE.MeshBasicMaterial | null = null;
  let signMat0!: THREE.MeshBasicMaterial;
  let glowMat!: THREE.MeshBasicMaterial;

  /* ---- sample the cave field on a regular grid */
  const H = 0.5;
  const NX = Math.round((CV.x1 - CV.x0) / H), NZ = Math.round((CV.z1 - CV.z0) / H);
  const VX = NX + 1, VZ = NZ + 1, NV = VX * VZ;
  const Dd = new Float32Array(NV), Ff = new Float32Array(NV), Gg = new Float32Array(NV);
  for (let j = 0; j < VZ; j++)
    for (let i = 0; i < VX; i++) {
      const x = CV.x0 + i * H, z = CV.z0 + j * H, k = j * VX + i;
      const d = depthIn(x, z);
      Dd[k] = d; Ff[k] = floorY(x, z); Gg[k] = gapAt(x, z, d);
    }
  const cells: number[] = []; // cell indices that contain cave
  for (let j = 0; j < NZ; j++)
    for (let i = 0; i < NX; i++) {
      const k = j * VX + i;
      if (Math.max(Gg[k], Gg[k + 1], Gg[k + VX], Gg[k + VX + 1]) > 0) cells.push(k);
    }

  /* ---- veins (random walks that crawl over the rock surface) + ore nodes: also the light sources for baked lighting */
  const lights: { x: number; y: number; z: number; r: number; s: number }[] = [];
  const surfN = (x: number, z: number, out: THREE.Vector3) => { // interior-facing normal of the roof surface
    const e = 0.3;
    const fx = (ceilYAt(x + e, z) - ceilYAt(x - e, z)) / (2 * e), fz = (ceilYAt(x, z + e) - ceilYAt(x, z - e)) / (2 * e);
    return out.set(fx, -1, fz).normalize();
  };
  const veinPos: number[] = [], veinCol: number[] = [], veinIdx: number[] = [];
  {
    const n = new THREE.Vector3(), n2 = new THREE.Vector3(), t = new THREE.Vector3(), sd = new THREE.Vector3();
    const pts: THREE.Vector3[] = [], nrm: THREE.Vector3[] = [];
    let made = 0, tries = 0;
    while (made < 150 && tries++ < 4000) {
      let x = rr(rng, CV.x0, ox - 6), z = rr(rng, CV.z0, CV.z1);
      const d0 = depthIn(x, z);
      if (d0 < 0.3 || d0 > 3.4) continue;
      let th = rng() * Math.PI * 2;
      pts.length = 0; nrm.length = 0;
      const steps = 9 + Math.floor(rng() * 12);
      for (let k = 0; k < steps; k++) {
        const d = depthIn(x, z);
        if (d < 0.08) break;
        const y = ceilYAt(x, z);
        surfN(x, z, n);
        pts.push(new THREE.Vector3(x, y, z).addScaledVector(n, 0.035));
        nrm.push(n.clone());
        th += (rng() - 0.5) * 1.0;
        x += Math.cos(th) * 0.5; z += Math.sin(th) * 0.5;
      }
      if (pts.length < 5) continue;
      made++;
      const w0 = rr(rng, 0.05, 0.13), base = veinPos.length / 3;
      const bright = rr(rng, 0.8, 1.2);
      for (let k = 0; k < pts.length; k++) {
        const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)];
        t.subVectors(b, a).normalize();
        n2.copy(nrm[k]);
        sd.crossVectors(t, n2).normalize();
        const w = w0 * (0.25 + Math.pow(Math.sin(Math.PI * (k / (pts.length - 1))), 0.6));
        for (const sgn of [1, -1]) {
          veinPos.push(pts[k].x + sd.x * w * sgn, pts[k].y + sd.y * w * sgn, pts[k].z + sd.z * w * sgn);
          veinCol.push(1.55 * bright, 0.24 * bright, 0.98 * bright);
        }
        if (k % 3 === 0) lights.push({ x: pts[k].x, y: pts[k].y, z: pts[k].z, r: 2.0, s: 0.07 });
        if (k < pts.length - 1) { const a2 = base + k * 2; veinIdx.push(a2, a2 + 1, a2 + 2, a2 + 1, a2 + 3, a2 + 2); }
      }
    }
  }

  // ore nodes (the minable glowing patches)
  const nodes: OreNode[] = [];
  const oreMats: THREE.Material[] = [];
  {
    const placed: THREE.Vector2[] = [];
    const up = new THREE.Vector3(0, 1, 0), n = new THREE.Vector3();
    let tries = 0;
    const TARGET = 36;
    while (nodes.length < TARGET && tries++ < 9000) {
      const x = rr(rng, CV.x0 + 2, ox - 7), z = rr(rng, CV.z0 + 2, CV.z1 - 2);
      const d = depthIn(x, z);
      if (d < 0.8 || d > 2.4) continue;
      if (placed.some((q) => Math.hypot(q.x - x, q.y - z) < (nodes.length < 10 ? 6.2 : 5.2))) continue;
      placed.push(new THREE.Vector2(x, z));
      const y = ceilYAt(x, z);
      surfN(x, z, n);
      // crystal cluster: a lumpy ore bulb + a fan of shards, merged into one mesh
      const parts: THREE.BufferGeometry[] = [];
      const col = (g: THREE.BufferGeometry, tip: [number, number, number], base: [number, number, number]) => {
        const ni = g.index ? g.toNonIndexed() : g;
        const pos = ni.attributes.position, arr = new Float32Array(pos.count * 3);
        let ymin = Infinity, ymax = -Infinity;
        for (let v = 0; v < pos.count; v++) { ymin = Math.min(ymin, pos.getY(v)); ymax = Math.max(ymax, pos.getY(v)); }
        for (let v = 0; v < pos.count; v++) {
          const u = (pos.getY(v) - ymin) / Math.max(1e-4, ymax - ymin);
          arr.set([lerp(base[0], tip[0], u), lerp(base[1], tip[1], u), lerp(base[2], tip[2], u)], v * 3);
        }
        ni.setAttribute('color', new THREE.BufferAttribute(arr, 3));
        for (const k of Object.keys(ni.attributes)) if (!['position', 'normal', 'color'].includes(k)) ni.deleteAttribute(k);
        return ni;
      };
      const bulb = new THREE.IcosahedronGeometry(0.46, 1);
      bulb.scale(1.25, 0.6, 1.1);
      const bp = bulb.attributes.position;
      for (let v = 0; v < bp.count; v++) { // lumpy
        const f = 1 + 0.16 * vnoise(bp.getX(v) * 4 + x, bp.getZ(v) * 4 + z);
        bp.setXYZ(v, bp.getX(v) * f, bp.getY(v) * f, bp.getZ(v) * f);
      }
      parts.push(col(bulb, [1.35, 0.3, 0.85], [0.85, 0.12, 0.5]));
      const ns = 5 + Math.floor(rng() * 4);
      for (let s = 0; s < ns; s++) {
        const h = rr(rng, 0.35, 0.95), r = rr(rng, 0.07, 0.16);
        const sh = new THREE.ConeGeometry(r, h, 5);
        sh.translate(0, h / 2, 0);
        const ang = rng() * Math.PI * 2, rad = rr(rng, 0, 0.34), tilt = rr(rng, 0.05, 0.55);
        sh.rotateX(Math.sin(ang) * tilt); sh.rotateZ(Math.cos(ang) * tilt);
        sh.translate(Math.cos(ang + 1) * rad, 0.05, Math.sin(ang + 1) * rad);
        parts.push(col(sh, [2.6, 0.9, 1.9], [1.4, 0.2, 0.85]));
      }
      const merged = mergeGeometries(parts, false)!;
      parts.forEach((p) => p.dispose());
      const mat = new THREE.MeshBasicMaterial({ vertexColors: true });
      oreMats.push(mat);
      const grp = new THREE.Group();
      grp.add(new THREE.Mesh(merged, mat));
      grp.position.set(x, y, z).addScaledVector(n, -0.03);
      grp.quaternion.setFromUnitVectors(up, n);
      grp.rotateY(rng() * 6.28);
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTex, color: 0xff3fae, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
      }));
      sprite.scale.setScalar(3.6);
      sprite.position.copy(n).multiplyScalar(0.55);
      grp.add(sprite);
      group.add(grp);
      const p = new THREE.Vector3(x, y, z).addScaledVector(n, 0.5);
      const node: OreNode = { p, hp: 8, regrow: 0, phase: rng() * 6.28, wob: 0, group: grp, mat, glow: sprite };
      grp.userData.node = node; nodes.push(node);
      lights.push({ x: p.x, y: p.y, z: p.z, r: 3.4, s: 0.75 });
    }
  }

  /* ---- interior mesh (floor + roof/walls), baked lighting, one shared MeshBasic material */
  const rockTex = rockTexture();
  {
    const pos = new Float32Array(NV * 2 * 3), col = new Float32Array(NV * 2 * 3), uv = new Float32Array(NV * 2 * 2);
    const rock = new THREE.Color();
    for (let j = 0; j < VZ; j++)
      for (let i = 0; i < VX; i++) {
        const k = j * VX + i, x = CV.x0 + i * H, z = CV.z0 + j * H;
        for (let side = 0; side < 2; side++) { // 0 = floor, 1 = roof
          const y = Ff[k] + (side ? Gg[k] : 0), vi = side * NV + k;
          pos.set([x, y, z], vi * 3);
          uv.set([x * 0.21 + y * 0.17, z * 0.21 + y * 0.29 + x * 0.04], vi * 2);
          const m = ox - x; // metres in from the mouth
          const amb = 0.2 + 0.42 * Math.exp(-m / 13);
          const ao = side ? 0.5 + 0.5 * Math.min(1, Gg[k] / 2.4) : 0.55 + 0.45 * Math.min(1, Math.max(0, Dd[k]) / 2.6);
          const deep = clamp(m / 70, 0, 1);
          rock.setRGB(lerp(0.74, 0.58, deep), lerp(0.48, 0.34, deep), lerp(0.32, 0.38, deep));
          const nz = 1 + 0.16 * vnoise(x * 0.8, z * 0.8 + y);
          let gl = 0;
          if (Gg[k] > 0 || Dd[k] > -0.5) {
            for (const L of lights) {
              const dx = L.x - x, dy = L.y - y, dz = L.z - z;
              const q = dx * dx + dy * dy + dz * dz;
              if (q < L.r * L.r * 6) gl += L.s * Math.exp(-q / (L.r * L.r));
            }
          }
          const f = amb * ao * (side ? 0.9 : 1) * nz;
          col.set([
            rock.r * f + PINK.r * Math.min(gl, 1.4) * 0.45,
            rock.g * f + PINK.g * Math.min(gl, 1.4) * 0.45,
            rock.b * f + PINK.b * Math.min(gl, 1.4) * 0.45,
          ], vi * 3);
        }
      }
    const idx: number[] = [];
    for (const k of cells) {
      const a = k, b = k + 1, c = k + VX, d = k + VX + 1;
      idx.push(a, c, b, b, c, d); // floor (faces up)
      const o = NV;
      idx.push(o + a, o + b, o + c, o + b, o + d, o + c); // roof (faces down)
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: rockTex, vertexColors: true }));
    mesh.frustumCulled = false;
    group.add(mesh);

    /* ---- exterior of the roof (the big pink dome that stands on the sand): same surface, seen from outside, lit by the sun */
    const eIdx: number[] = [];
    const ecol = new Float32Array(NV * 3);
    for (const k of cells) {
      const i = k % VX;
      if (i >= NX - 0) continue;
      const x = CV.x0 + i * H;
      if (x < ox - 34) continue;
      const top = Math.max(Ff[k] + Gg[k], Ff[k + 1] + Gg[k + 1], Ff[k + VX] + Gg[k + VX], Ff[k + VX + 1] + Gg[k + VX + 1]);
      if (top < -0.4) continue;
      eIdx.push(k, k + 1, k + VX, k + 1, k + VX + 1, k + VX);
    }
    for (let j = 0; j < VZ; j++)
      for (let i = 0; i < VX; i++) {
        const k = j * VX + i, x = CV.x0 + i * H, z = CV.z0 + j * H;
        const y = Ff[k] + Gg[k];
        const v = 0.9 + 0.12 * vnoise(x * 0.5, z * 0.5);
        const hot = clamp((y + 0.3) / 6, 0, 1); // higher = lighter pink
        ecol.set([lerp(0.8, 1.0, hot) * v, lerp(0.3, 0.46, hot) * v, lerp(0.55, 0.78, hot) * v], k * 3);
      }
    const eg = new THREE.BufferGeometry();
    eg.setAttribute('position', new THREE.BufferAttribute(pos.subarray(NV * 3), 3));
    eg.setAttribute('color', new THREE.BufferAttribute(ecol, 3));
    eg.setIndex(eIdx.map((q) => q)); // winding: faces down; the BackSide material shows the outside
    eg.computeVertexNormals();
    eg.computeBoundingSphere();
    // computeVertexNormals follows the winding (down); with BackSide three flips the normal for lighting
    extMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.08, side: THREE.BackSide, emissive: 0xff2f93, emissiveIntensity: 0.12 });
    const ext = new THREE.Mesh(eg, extMat);
    ext.castShadow = true; ext.receiveShadow = true;
    group.add(ext);
  }

  // glowing vein ribbons
  if (veinIdx.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(veinPos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(veinCol, 3));
    g.setIndex(veinIdx);
    veinMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const m = new THREE.Mesh(g, veinMat);
    m.frustumCulled = false;
    group.add(m);
  }

  /* ---- the entrance: pink arches, sign, soft pink hills and crystal spires */
  const pinkMat = new THREE.MeshStandardMaterial({ color: 0xff6fb7, roughness: 0.32, metalness: 0.12, emissive: 0xff2f93, emissiveIntensity: 0.15 });
  const pinkSoft = new THREE.MeshStandardMaterial({ color: 0xffa6d4, roughness: 0.4, metalness: 0.05, emissive: 0xff5fae, emissiveIntensity: 0.12 });
  const crystalMat = new THREE.MeshStandardMaterial({ color: 0xff7fc6, roughness: 0.2, metalness: 0.2, emissive: 0xff2fa0, emissiveIntensity: 0.9, flatShading: true });
  const circle = (x: number, z: number, r: number) => obstacles.push({ minx: x - r, maxx: x + r, minz: z - r, maxz: z + r, sd: (px, pz) => Math.hypot(px - x, pz - z) - r });
  const add = (m: THREE.Mesh, cast = true) => { m.castShadow = cast; m.receiveShadow = true; group.add(m); return m; };

  for (const [dx, R, tube, mat] of [[2.8, 8.7, 0.8, pinkMat], [1.1, 7.9, 0.55, pinkSoft]] as [number, number, number, THREE.Material][]) {
    const arch = new THREE.Mesh(new THREE.TorusGeometry(R, tube, 14, 64, Math.PI), mat);
    arch.rotation.y = Math.PI / 2;
    arch.scale.set(1, 1.06, 1);
    arch.position.set(ox + dx, 0, oz);
    add(arch);
    for (const s of [-1, 1]) { // rounded feet
      const foot = new THREE.Mesh(new THREE.SphereGeometry(tube * 1.5, 16, 12), mat);
      foot.scale.y = 0.7;
      foot.position.set(ox + dx, 0, oz + s * R);
      add(foot);
      circle(ox + dx, oz + s * R, tube * 1.3);
    }
  }
  // sign above the arch
  {
    const tex = signTexture();
    const signMat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, side: THREE.DoubleSide });
    const signMesh = new THREE.Mesh(new THREE.PlaneGeometry(13, 3.25), signMat);
    signMesh.rotation.y = Math.PI / 2;
    signMesh.position.set(ox + 2.9, 11.9, oz);
    signMat0 = signMat;
    group.add(signMesh);
    for (const s of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 3.1, 10), pinkMat);
      post.position.set(ox + 2.8, 9.0, oz + s * 4.2);
      add(post);
    }
  }
  // soft pink hills flanking the dome (+ crystal spires)
  const hills: [number, number, number][] = [[-2, 12.8, 3.8], [-9, 10.8, 2.9], [3.5, 16, 2.6], [-14, 8.6, 2.2]];
  for (const [dx, dz, r] of hills) for (const s of [-1, 1]) {
    const hill = new THREE.Mesh(new THREE.SphereGeometry(r, 22, 12, 0, Math.PI * 2, 0, Math.PI / 2), pinkSoft);
    hill.scale.y = 0.72;
    hill.position.set(ox + dx, -0.05, oz + s * dz);
    add(hill);
    circle(ox + dx, oz + s * dz, r * 0.92);
  }
  for (const s of [-1, 1]) {
    const spires = new THREE.Group();
    for (let k = 0; k < 5; k++) {
      const h = rr(rng, 1.4, 3.4), cone = new THREE.Mesh(new THREE.ConeGeometry(rr(rng, 0.22, 0.4), h, 5), crystalMat);
      cone.position.set(rr(rng, -0.9, 0.9), h / 2 - 0.1, rr(rng, -0.9, 0.9));
      cone.rotation.set(rr(rng, -0.25, 0.25), rng() * 3, rr(rng, -0.25, 0.25));
      cone.castShadow = true;
      spires.add(cone);
    }
    spires.position.set(ox + 4.6, 0, oz + s * 10.6);
    group.add(spires);
    circle(ox + 4.6, oz + s * 10.6, 1.2);
  }
  // soft pink pool of light on the sand in front of the mouth (a "welcome mat" glow)
  {
    const g = new THREE.Mesh(new THREE.PlaneGeometry(22, 22), new THREE.MeshBasicMaterial({ map: glowTex, color: 0xff3fae, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    g.rotation.x = -Math.PI / 2;
    g.position.set(ox + 8, 0.06, oz);
    glowMat = g.material as THREE.MeshBasicMaterial;
    group.add(g);
  }

  /* ---- collision: the dome is solid from outside; once inside, the rock walls are */
  obstacles.push({
    minx: ox - 28, maxx: ox - 1.0, minz: oz - 9, maxz: oz + 9,
    sd: (x, z) => (state.inside ? 1e3 : sdPoly(x, z, DOME_POLY)),
  });
  obstacles.push({
    minx: CV.x0 - 4, maxx: ox + 7, minz: CV.z0 - 4, maxz: CV.z1 + 4,
    sd: (x, z) => (state.inside ? depthIn(x, z) - CV.wallPad : 1e3),
  });

  /* ---- hole in the beach sand over the open part of the ramp */
  const HX0 = CV.x0, HX1 = ox + 2, HZ0 = CV.z0, HZ1 = CV.z1, HS = 0.5;
  const HW = Math.round((HX1 - HX0) / HS), HH = Math.round((HZ1 - HZ0) / HS);
  const hd = new Uint8Array(HW * HH);
  for (let j = 0; j < HH; j++)
    for (let i = 0; i < HW; i++) {
      const x = HX0 + (i + 0.5) * HS, z = HZ0 + (j + 0.5) * HS;
      const d = depthIn(x, z);
      let v = -1;
      if (d > 0 && x < ox) {
        const f = floorY(x, z);
        v = Math.min(f + gapAt(x, z, d), -f);
      }
      hd[j * HW + i] = Math.round(clamp(0.5 + v / 8, 0, 1) * 255);
    }
  const holeTex = new THREE.DataTexture(hd, HW, HH, THREE.RedFormat, THREE.UnsignedByteType);
  holeTex.magFilter = THREE.LinearFilter; holeTex.minFilter = THREE.LinearFilter;
  holeTex.wrapS = holeTex.wrapT = THREE.ClampToEdgeWrapping;
  holeTex.needsUpdate = true;

  /* ------------------------------------------------------------------ pickaxe + mining */
  let holder: THREE.Group | null = null;
  const view = buildViewPick();
  let viewAttached = false;
  let swingT = -1, struck = false, cooldown = 0;
  let wasInCave = false;
  const me = { x: 0, y: 0, z: 0, yaw: 0, fpv: false, onFoot: false };
  const REACH = 3.1;

  const findNode = (strictCone: boolean): OreNode | null => {
    let best: OreNode | null = null, bd = REACH;
    const fx = -Math.sin(me.yaw), fz = -Math.cos(me.yaw);
    for (const n of nodes) {
      const dx = n.p.x - me.x, dy = n.p.y - (me.y + 1.25), dz = n.p.z - me.z;
      const d = Math.hypot(dx, dy, dz);
      if (d > bd) continue;
      if (strictCone) {
        const h = Math.hypot(dx, dz) || 1e-3;
        if ((dx * fx + dz * fz) / h < 0.35) continue;
      }
      best = n; bd = d;
    }
    return best;
  };

  // particles
  const NP = 56;
  const pGeo = new THREE.OctahedronGeometry(0.06, 0);
  const pMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 0.7, 1.7) });
  const parts = new THREE.InstancedMesh(pGeo, pMat, NP);
  parts.frustumCulled = false;
  parts.count = NP;
  const pv = Array.from({ length: NP }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0, s: 1 }));
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S1 = new THREE.Vector3(), E = new THREE.Euler();
  for (let i = 0; i < NP; i++) { M.makeScale(0, 0, 0); parts.setMatrixAt(i, M); }
  group.add(parts);
  let pCursor = 0;
  const burst = (p: THREE.Vector3, n: number, power: number) => {
    for (let i = 0; i < n; i++) {
      const q = pv[pCursor++ % NP];
      q.p.copy(p);
      q.v.set((Math.random() - 0.5) * power, Math.random() * power * 0.8 + 0.8, (Math.random() - 0.5) * power);
      q.life = 0.5 + Math.random() * 0.45; q.s = 0.7 + Math.random() * 1.1;
    }
  };

  const strike = () => {
    const node = findNode(me.fpv);
    if (!node) {
      cave.onMine?.({ reward: 0, hit: false, depleted: false, x: me.x - Math.sin(me.yaw) * 1.4, y: me.y + 1.1, z: me.z - Math.cos(me.yaw) * 1.4, msg: 'NO ORE IN REACH · STEP UP TO A GLOWING PINK WALL' });
      return;
    }
    if (node.hp <= 0) {
      cave.onMine?.({ reward: 0, hit: false, depleted: true, x: node.p.x, y: node.p.y, z: node.p.z, msg: 'THIS VEIN IS SPENT · IT REGROWS SOON' });
      burst(node.p, 4, 1.6);
      return;
    }
    node.hp--; node.wob = 1;
    if (node.hp === 0) node.regrow = 50;
    economy.earn(MINE_REWARD, 'mining');
    burst(node.p, 16, 3.4);
    cave.onMine?.({ reward: MINE_REWARD, hit: true, depleted: node.hp === 0, x: node.p.x, y: node.p.y, z: node.p.z, msg: node.hp === 0 ? 'VEIN EXHAUSTED · REGROWS IN ~50 S' : undefined });
  };

  const cave: Cave = {
    group,
    state,
    hole: { tex: holeTex, rect: [HX0, HZ0, HW * HS, HH * HS] },
    nearSite: (x, z) => x > ox - 32 && x < ox + 28 && Math.abs(z - oz) < 28,
    groundH: (x, z) => (state.inside && inCaveBox(x, z) ? floorY(x, z) : null),
    ceilH: (x, z) => (state.inside && inCaveBox(x, z) ? ceilYAt(x, z) : 1e9),
    setEnv: (lamp, neon) => {
      const n = clamp(lamp, 0, 1);
      pinkMat.emissiveIntensity = 0.15 + n * 0.55;
      pinkSoft.emissiveIntensity = 0.12 + n * 0.4;
      crystalMat.emissiveIntensity = 0.7 + n * 1.5;
      extMat.emissiveIntensity = 0.1 + n * 0.45;
      signMat0.color.setScalar(0.85 + clamp(neon, 0, 3.2) * 0.25);
      glowMat.opacity = 0.18 + n * 0.5;
    },
    update: (dt0, t) => {
      const dt = clamp(dt0, 0, 0.1);
      cooldown = Math.max(0, cooldown - dt);
      if (swingT >= 0) {
        swingT += dt;
        if (!struck && swingT >= HIT_AT) { struck = true; strike(); }
        if (swingT >= SWING_TIME) { swingT = -1; state.swing = -1; }
        else state.swing = swingT;
      }
      for (const n of nodes) {
        if (n.regrow > 0) { n.regrow -= dt; if (n.regrow <= 0) n.hp = 8; }
        n.wob = Math.max(0, n.wob - dt * 4);
        const life = n.hp / 8;
        const target = n.hp > 0 ? 0.5 + 0.5 * life : 0.28 + (n.regrow > 0 ? 0.3 * (1 - n.regrow / 50) : 0);
        const s = target * (1 - 0.12 * n.wob);
        n.group.scale.setScalar(lerp(n.group.scale.x || 1, s, 1 - Math.exp(-dt * 10)));
        const pulse = 0.85 + 0.15 * Math.sin(t * 2.2 + n.phase);
        const b = (n.hp > 0 ? 0.55 + 0.45 * life : 0.25) * pulse * (1 + n.wob * 0.8);
        n.mat.color.setScalar(b);
        n.glow.material.opacity = (n.hp > 0 ? 0.25 + 0.4 * life : 0.05) * pulse + n.wob * 0.3;
      }
      if (veinMat) veinMat.color.setScalar(0.8 + 0.2 * Math.sin(t * 1.7));
      for (let i = 0; i < NP; i++) {
        const q = pv[i];
        if (q.life > 0) {
          q.life -= dt;
          q.v.y -= 9 * dt;
          q.p.addScaledVector(q.v, dt);
          const s = Math.max(0, q.life) * 1.6 * q.s;
          E.set(q.life * 7, q.life * 5, 0); Q.setFromEuler(E);
          M.compose(q.p, Q, S1.setScalar(s));
        } else M.makeScale(0, 0, 0);
        parts.setMatrixAt(i, M);
      }
      parts.instanceMatrix.needsUpdate = true;
    },
    track: (onFoot, x, y, z, yaw, fpv) => {
      me.x = x; me.y = y; me.z = z; me.yaw = yaw; me.fpv = fpv; me.onFoot = onFoot;
      if (!onFoot) { state.inside = false; }
      else if (!state.inside) {
        if (x < ox - 0.1 && x > ox - 1.5 && Math.abs(z - oz) < 5.4) state.inside = true;
      } else if (x > ox + 0.4) state.inside = false;
      const deep = state.inside ? clamp(-y / 3.6, 0, 1) : 0;
      state.light += (deep - state.light) * 0.12;
      const inCave = state.inside && x < ox - 2;
      if (wasInCave !== inCave) {
        wasInCave = inCave;
        if (inCave) cave.onNotice?.("BONNIE'S PUH · PRESS X TO EQUIP YOUR PICKAXE");
        else if (state.equipped) { state.equipped = false; swingT = -1; state.swing = -1; cave.onNotice?.('PICKAXE STOWED'); }
      }
    },
    toggleEquip: () => {
      if (!(state.inside && me.x < ox - 2)) return 'PICKAXES ARE ONLY FOR THE CAVE · WALK INTO BONNIE\'S PUH';
      state.equipped = !state.equipped;
      if (!state.equipped) { swingT = -1; state.swing = -1; }
      return state.equipped ? 'PICKAXE EQUIPPED · R OR CLICK TO MINE · +10 CC A SWING' : 'PICKAXE STOWED';
    },
    swing: () => {
      if (!state.equipped) return { started: false, faceYaw: null, msg: state.inside && me.x < ox - 2 ? 'PRESS X TO EQUIP YOUR PICKAXE FIRST' : undefined };
      if (swingT >= 0 || cooldown > 0) return { started: false, faceYaw: null };
      swingT = 0; struck = false; cooldown = SWING_TIME + 0.06; state.swing = 0;
      const n = findNode(false);
      return { started: true, faceYaw: n && !me.fpv ? Math.atan2(-(n.p.x - me.x), -(n.p.z - me.z)) : null };
    },
    poseWalker: (h, fpv) => {
      const show = state.equipped && me.onFoot;
      if (holder) holder.visible = show && !fpv;
      view.root.visible = show && fpv;
      if (!show) return;
      if (fpv) view.set(swingT);
      else poseArm(h, swingT);
    },
    attach: (h, camera) => {
      holder = attachToHand(h);
      if (!viewAttached) { camera.add(view.root); viewAttached = true; }
    },
    hint: () => {
      const inCave = state.inside && me.x < ox - 2;
      if (!inCave) return null;
      if (!state.equipped) return { text: 'X · EQUIP PICKAXE', tone: 'info' };
      const n = findNode(false);
      if (n && n.hp > 0) return { text: `R / CLICK · MINE  +${MINE_REWARD} CC`, tone: 'mine' };
      if (n) return { text: 'VEIN SPENT · REGROWING', tone: 'warn' };
      return { text: 'FIND A GLOWING PINK WALL · X STOWS PICKAXE', tone: 'info' };
    },
    zone: (x, z) => {
      if (state.inside && x < ox - 2 && inCaveBox(x, z)) return 'cave';
      if (x > ox - 30 && x < ox + 30 && Math.abs(z - oz) < 30) return 'entrance';
      return null;
    },
    reset: () => { state.inside = false; state.equipped = false; state.light = 0; swingT = -1; state.swing = -1; wasInCave = false; },
    onMine: null, onNotice: null,
    map: { x: ox, z: oz, name: "BONNIE'S PUH" }, // exact mouth coordinates: x -480, z 462
  };
  void CHAMBERS;
  return cave;
}
