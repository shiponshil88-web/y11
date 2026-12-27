import { applySSS, SKIN_SSS } from './sss';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { clamp } from './math';

/**
 * Stylised low-poly humans. Every body part is a single vertex-coloured mesh (one shared material), hung on a small
 * skeleton of pivots: hips -> torso/head/shoulders -> elbows, hips -> knees.  The same rig is used by the controllable
 * player and by the NPC pedestrians; only the palette / proportions differ.
 */

export interface HumanLook {
  skin: string; hair: string; top: string; topAccent: string; pants: string; shoes: string;
  hairStyle: 'short' | 'long' | 'cap' | 'bald' | 'beanie'; backpack: boolean; height: number; width: number; jacket: boolean;
  capColor?: string;
}

export interface Human {
  root: THREE.Group;
  body: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  shoulderL: THREE.Group; shoulderR: THREE.Group; elbowL: THREE.Group; elbowR: THREE.Group;
  hipL: THREE.Group; hipR: THREE.Group; kneeL: THREE.Group; kneeR: THREE.Group;
  meshes: THREE.Mesh[];
  phase: number;
  /** smoothed 0..1 blend towards the airborne pose */
  air: number;
  /** smoothed 0..1 blend of "gait amplitude" (0 = idle, 1 = full stride) */
  amp: number;
  look: HumanLook;
}

const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.04 });
mat.customProgramCacheKey = () => 'human-skin-v1';
mat.onBeforeCompile = (sh) => {
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float aSkin;\nvarying float vSkin;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSkin = aSkin;');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vSkin;');
};
applySSS(mat, { ...SKIN_SSS, mask: 'vSkin' });

const paint = (g: THREE.BufferGeometry, hex: string, skin = false) => {
  const c = new THREE.Color(hex);
  const n = g.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  g.setAttribute('aSkin', new THREE.BufferAttribute(new Float32Array(n).fill(skin ? 1 : 0), 1)); // subsurface-scattering mask
  return g;
};
const at = (g: THREE.BufferGeometry, x: number, y: number, z: number) => { g.translate(x, y, z); return g; };
const merge = (gs: THREE.BufferGeometry[]) => {
  // primitives are a mix of indexed / non-indexed: normalise so every attribute set matches
  const flat = gs.map((x) => {
    const n = x.index ? x.toNonIndexed() : x;
    for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'color' && k !== 'aSkin') n.deleteAttribute(k);
    return n;
  });
  const g = mergeGeometries(flat, false)!;
  gs.forEach((x) => x.dispose());
  flat.forEach((x) => x.dispose());
  return g;
};
const part = (g: THREE.BufferGeometry, parent: THREE.Object3D, shadow: boolean, list: THREE.Mesh[]) => {
  const m = new THREE.Mesh(g, mat);
  m.castShadow = shadow;
  parent.add(m);
  list.push(m);
  return m;
};
const pivot = (parent: THREE.Object3D, x: number, y: number, z: number) => {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  parent.add(g);
  return g;
};

/** build a human whose feet stand on y = 0, facing -z (same convention as the cars) */
export function buildHuman(look: HumanLook): Human {
  const root = new THREE.Group();
  const meshes: THREE.Mesh[] = [];
  const body = pivot(root, 0, 0, 0);
  const HIP_Y = 0.9;
  const hips = pivot(body, 0, HIP_Y, 0);
  const torso = pivot(hips, 0, 0, 0);

  // ---- torso: shirt / jacket, belt, collar
  const tg: THREE.BufferGeometry[] = [];
  tg.push(paint(at(new RoundedBoxGeometry(0.44, 0.56, 0.25, 2, 0.07), 0, 0.31, 0), look.top));
  if (look.jacket) tg.push(paint(at(new THREE.BoxGeometry(0.06, 0.5, 0.262), 0, 0.31, 0), look.topAccent)); // zip / stripe
  else tg.push(paint(at(new THREE.BoxGeometry(0.447, 0.07, 0.255), 0, 0.5, 0), look.topAccent)); // shirt yoke band
  tg.push(paint(at(new THREE.BoxGeometry(0.43, 0.06, 0.245), 0, 0.03, 0), '#1b1f27')); // belt
  tg.push(paint(at(new THREE.CylinderGeometry(0.055, 0.065, 0.08, 8), 0, 0.62, 0), look.skin, true)); // neck
  if (look.backpack) {
    tg.push(paint(at(new RoundedBoxGeometry(0.34, 0.42, 0.16, 2, 0.05), 0, 0.33, 0.2), look.topAccent));
    tg.push(paint(at(new THREE.BoxGeometry(0.3, 0.05, 0.02), 0, 0.5, 0.285), '#111'));
  }
  part(merge(tg), torso, true, meshes);

  // ---- head
  const head = pivot(torso, 0, 0.77, 0);
  const hg: THREE.BufferGeometry[] = [];
  hg.push(paint(new THREE.SphereGeometry(0.125, 14, 12), look.skin, true));
  hg.push(paint(at(new THREE.BoxGeometry(0.03, 0.026, 0.02), -0.045, 0.012, -0.115), '#12151c')); // eyes
  hg.push(paint(at(new THREE.BoxGeometry(0.03, 0.026, 0.02), 0.045, 0.012, -0.115), '#12151c'));
  hg.push(paint(at(new THREE.BoxGeometry(0.03, 0.04, 0.03), 0, -0.02, -0.122), look.skin, true));
  const cap = (col: string, brim: boolean, r = 0.138) => {
    const c = new THREE.SphereGeometry(r, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.52);
    c.translate(0, 0.012, 0.004);
    hg.push(paint(c, col));
    if (brim) hg.push(paint(at(new THREE.BoxGeometry(0.2, 0.012, 0.11), 0, 0.045, -0.16), col));
  };
  switch (look.hairStyle) {
    case 'short': cap(look.hair, false, 0.133); break;
    case 'long':
      cap(look.hair, false, 0.136);
      hg.push(paint(at(new RoundedBoxGeometry(0.27, 0.3, 0.09, 2, 0.04), 0, -0.1, 0.1), look.hair));
      break;
    case 'cap': cap(look.hair, false, 0.131); cap(look.capColor || '#e11d48', true, 0.142); break;
    case 'beanie': cap(look.capColor || '#334155', false, 0.146); hg.push(paint(at(new THREE.CylinderGeometry(0.147, 0.147, 0.035, 14), 0, 0.04, 0), look.topAccent)); break;
    default: break;
  }
  part(merge(hg), head, true, meshes);

  // ---- arms (shoulder -> elbow)
  const mkArm = (side: number) => {
    const sh = pivot(torso, side * 0.285, 0.52, 0);
    const up: THREE.BufferGeometry[] = [paint(at(new THREE.CapsuleGeometry(0.058, 0.2, 3, 8), 0, -0.14, 0), look.top)];
    up.push(paint(at(new THREE.SphereGeometry(0.066, 8, 6), 0, 0, 0), look.top));
    part(merge(up), sh, true, meshes);
    const el = pivot(sh, 0, -0.29, 0);
    const lo: THREE.BufferGeometry[] = [];
    lo.push(paint(at(new THREE.CapsuleGeometry(0.05, 0.16, 3, 8), 0, -0.12, 0), look.jacket ? look.top : look.skin, !look.jacket));
    lo.push(paint(at(new THREE.SphereGeometry(0.056, 8, 6), 0, -0.275, 0), look.jacket ? '#111827' : look.skin, !look.jacket)); // hand / glove
    part(merge(lo), el, false, meshes);
    return [sh, el] as const;
  };
  const [shoulderL, elbowL] = mkArm(-1);
  const [shoulderR, elbowR] = mkArm(1);

  // ---- legs (hip -> knee)
  const mkLeg = (side: number) => {
    const hp = pivot(hips, side * 0.105, -0.01, 0);
    part(paint(at(new THREE.CapsuleGeometry(0.083, 0.26, 3, 8), 0, -0.22, 0), look.pants), hp, true, meshes);
    const kn = pivot(hp, 0, -0.43, 0);
    const sg: THREE.BufferGeometry[] = [];
    sg.push(paint(at(new THREE.CapsuleGeometry(0.07, 0.26, 3, 8), 0, -0.2, 0), look.pants));
    sg.push(paint(at(new RoundedBoxGeometry(0.13, 0.085, 0.27, 2, 0.03), 0, -0.405, -0.04), look.shoes));
    sg.push(paint(at(new THREE.BoxGeometry(0.133, 0.02, 0.275), 0, -0.445, -0.04), '#e5e7eb')); // sole
    part(merge(sg), kn, true, meshes);
    return [hp, kn] as const;
  };
  const [hipL, kneeL] = mkLeg(-1);
  const [hipR, kneeR] = mkLeg(1);

  root.scale.set(look.width * look.height, look.height, look.width * look.height);
  return { root, body, torso, head, shoulderL, shoulderR, elbowL, elbowR, hipL, hipR, kneeL, kneeR, meshes, phase: Math.random() * 6, air: 0, amp: 0, look };
}

/**
 * Procedural pose.  `speed` = horizontal speed (m/s), `vy` = vertical velocity, `airborne` = feet off the ground.
 * Walk -> jog -> sprint is a continuous blend: stride, knee lift, elbow bend and forward lean all scale with speed.
 */
export function poseHuman(h: Human, dt: number, speed: number, airborne: boolean, vy = 0, time = 0, landKick = 0) {
  const k = (r: number) => 1 - Math.exp(-dt * r);
  const moving = speed > 0.12;
  h.amp += ((moving ? 1 : 0) - h.amp) * k(10);
  h.air += ((airborne ? 1 : 0) - h.air) * k(airborne ? 16 : 9);
  if (moving) h.phase += dt * clamp(speed * 4.1, 0, 30);

  const run = clamp((speed - 2.4) / 4.6, 0, 1); // 0 walk .. 1 sprint
  const A = h.amp * (0.38 + clamp(speed * 0.1, 0, 0.35) + run * 0.3); // thigh swing amplitude (rad)
  const s = Math.sin(h.phase), c = Math.cos(h.phase);
  const ground = 1 - h.air;
  const breathe = Math.sin(time * 1.8 + h.look.height * 10) * 0.015;

  // legs: thigh swing + knee flexion peaking while the leg swings forward
  const thL = s * A, thR = -s * A;
  const flex = (cs: number) => (0.08 + (0.35 + run * 0.9) * Math.max(0, cs)) * h.amp;
  const kL = flex(c), kR = flex(-c);
  // jump pose: lead leg forward, trailing leg tucked
  const up = clamp(vy / 6, -1, 1);
  const airThL = 0.55 + 0.25 * up, airThR = -0.35 + 0.15 * up, airKL = 0.9 - 0.3 * up, airKR = 1.25 - 0.4 * up;
  h.hipL.rotation.x = thL * ground + airThL * h.air;
  h.hipR.rotation.x = thR * ground + airThR * h.air;
  h.kneeL.rotation.x = -(kL * ground + airKL * h.air);
  h.kneeR.rotation.x = -(kR * ground + airKR * h.air);

  // arms swing against the legs, elbows bend more as speed rises
  const armA = A * 0.95;
  const elb = (0.22 + run * 1.05) * h.amp + 0.1;
  const aL = -s * armA, aR = s * armA;
  h.shoulderL.rotation.x = aL * ground + (-2.5 + up * 0.35) * h.air;
  h.shoulderR.rotation.x = aR * ground + (-2.4 + up * 0.35) * h.air;
  h.shoulderL.rotation.z = (-0.05 - breathe) * ground - 0.55 * h.air;
  h.shoulderR.rotation.z = (0.05 + breathe) * ground + 0.55 * h.air;
  h.elbowL.rotation.x = (elb + Math.max(0, s) * 0.2 * h.amp) * ground + 0.35 * h.air;
  h.elbowR.rotation.x = (elb + Math.max(0, -s) * 0.2 * h.amp) * ground + 0.35 * h.air;

  // torso: forward lean, counter-rotation, vertical bob, landing squash
  const lean = (0.04 + run * 0.26) * h.amp + 0.1 * h.air * (up < 0 ? 0 : 1);
  h.torso.rotation.x = -lean;
  h.torso.rotation.y = s * 0.16 * A * 1.6 * ground;
  h.head.rotation.x = lean * 0.7 + breathe;
  h.head.rotation.y = -h.torso.rotation.y * 0.8;
  const bob = Math.abs(c) * (0.025 + run * 0.045) * h.amp * ground;
  h.body.position.y = bob - landKick * 0.12 + breathe * 0.4;
  h.body.rotation.z = s * 0.025 * h.amp * ground;
}

/* ------------------------------------------------------------------ looks */
const SKIN = ['#f3cfb3', '#e8b48e', '#cf9467', '#a86b44', '#7a4a2d', '#4f2f1e', '#f6dcc6'];
const HAIR = ['#14110f', '#2b1b12', '#4a2e1a', '#7a5230', '#c9a15a', '#9a3412', '#9ca3af', '#111827'];
const TOPS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#3b82f6', '#8b5cf6', '#ec4899', '#e5e7eb', '#0f172a', '#64748b', '#be123c', '#0ea5e9', '#84cc16'];
const ACCENT = ['#0b1020', '#f8fafc', '#1e293b', '#fbbf24', '#22d3ee', '#a21caf', '#334155'];
const PANTS = ['#1e293b', '#0f172a', '#334155', '#3f3f46', '#78350f', '#1e3a8a', '#14532d', '#44403c', '#111827', '#7c2d12'];
const SHOES = ['#111827', '#f8fafc', '#b91c1c', '#1d4ed8', '#262626', '#f59e0b'];
const pk = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];

export function randomLook(): HumanLook {
  const child = Math.random() < 0.07;
  return {
    skin: pk(SKIN), hair: pk(HAIR), top: pk(TOPS), topAccent: pk(ACCENT), pants: pk(PANTS), shoes: pk(SHOES),
    hairStyle: pk(['short', 'short', 'long', 'cap', 'bald', 'beanie', 'long', 'short']),
    backpack: Math.random() < 0.3, jacket: Math.random() < 0.4,
    height: child ? 0.7 + Math.random() * 0.08 : 0.9 + Math.random() * 0.2,
    width: 0.92 + Math.random() * 0.2,
    capColor: pk(TOPS),
  };
}

/** the hero: neon-cyan bomber jacket, dark jeans, white sneakers, fuchsia cap */
export const PLAYER_LOOK: HumanLook = {
  skin: '#e2b08a', hair: '#1c1410', top: '#0e7490', topAccent: '#ff2bd6', pants: '#10131c', shoes: '#f8fafc',
  hairStyle: 'cap', backpack: false, jacket: true, height: 1.0, width: 1, capColor: '#ff2bd6',
};
