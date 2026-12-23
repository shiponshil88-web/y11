import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Human } from './people';
import { clamp } from './math';

/** Mining pickaxe: model (held in the right hand / shown on the camera in first person) + swing animation. */

const paint = (g: THREE.BufferGeometry, hex: string) => {
  const ni = g.index ? g.toNonIndexed() : g;
  const c = new THREE.Color(hex);
  const n = ni.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  ni.setAttribute('color', new THREE.BufferAttribute(a, 3));
  for (const k of Object.keys(ni.attributes)) if (!['position', 'normal', 'color'].includes(k)) ni.deleteAttribute(k);
  return ni;
};

let shared: THREE.BufferGeometry | null = null;
const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.55, emissive: 0x3a0a26, emissiveIntensity: 1 });

/** origin = the fist; the handle runs along -y (the same way the forearm points), the head is across the far end (tips along +-z) */
export function buildPickaxe(): THREE.Group {
  if (!shared) {
    const parts: THREE.BufferGeometry[] = [];
    const handle = new THREE.CylinderGeometry(0.021, 0.027, 0.92, 8);
    handle.translate(0, -0.33, 0);
    parts.push(paint(handle, '#8b5a2b'));
    const grip = new THREE.CylinderGeometry(0.03, 0.03, 0.2, 8); // taped grip
    grip.translate(0, -0.02, 0);
    parts.push(paint(grip, '#3b1d3a'));
    const knob = new THREE.SphereGeometry(0.034, 8, 6);
    knob.translate(0, 0.14, 0);
    parts.push(paint(knob, '#3b1d3a'));
    const collar = new THREE.BoxGeometry(0.075, 0.1, 0.12);
    collar.translate(0, -0.79, 0);
    parts.push(paint(collar, '#6b7280'));
    // pick head: two tapered, slightly drooping blades
    for (const side of [1, -1]) {
      const blade = new THREE.ConeGeometry(0.045, 0.34, 6); // cone axis +y -> rotate so the tip points along side * z
      blade.rotateX(side * Math.PI / 2);
      blade.translate(0, -0.8, side * 0.23);
      parts.push(paint(blade, '#cbd5e1'));
      const tip = new THREE.ConeGeometry(0.02, 0.1, 6);
      tip.rotateX(side * Math.PI / 2);
      tip.translate(0, -0.8, side * 0.45);
      parts.push(paint(tip, '#ff7ac8'));
    }
    const mid = new THREE.BoxGeometry(0.06, 0.07, 0.14);
    mid.translate(0, -0.8, 0);
    parts.push(paint(mid, '#94a3b8'));
    shared = mergeGeometries(parts, false);
    parts.forEach((p) => p.dispose());
  }
  const g = new THREE.Group();
  const m = new THREE.Mesh(shared!, mat);
  m.castShadow = true;
  g.add(m);
  return g;
}

/* ------------------------------------------------------------------ swing timeline */
export const SWING_TIME = 0.56; // seconds for the whole swing
export const HIT_AT = 0.27; // the blade lands here
const ease = (t: number) => t * t * (3 - 2 * t);

/** total arm angle (shoulder + elbow, radians about x; negative = up / back, ~1.7 = straight forward) over the swing */
export function swingAngles(t: number, kind: 'arm' | 'view'): { sh: number; el: number } {
  // [carry, wind-up, strike, follow-through]
  const carry = kind === 'arm' ? { sh: 0.25, el: 2.2 } : { sh: 0.0, el: 2.35 };
  const wind = { sh: -2.75, el: 0.45 };
  const hit = { sh: 1.25, el: 0.5 };
  const lerpA = (a: { sh: number; el: number }, b: { sh: number; el: number }, u: number) => ({ sh: a.sh + (b.sh - a.sh) * u, el: a.el + (b.el - a.el) * u });
  if (t < 0) return carry;
  if (t < 0.15) return lerpA(carry, wind, ease(t / 0.15));
  if (t < HIT_AT) { const u = (t - 0.15) / (HIT_AT - 0.15); return lerpA(wind, hit, u * u); }
  if (t < SWING_TIME) return lerpA(hit, carry, ease(clamp((t - HIT_AT) / (SWING_TIME - HIT_AT), 0, 1)));
  return carry;
}

/** put the pickaxe in the character's right hand (returns the holder so it can be shown / hidden) */
export function attachToHand(h: Human): THREE.Group {
  const p = buildPickaxe();
  p.position.set(0, -0.275, 0);
  p.rotation.set(0, 0, 0);
  p.visible = false;
  h.elbowR.add(p);
  return p;
}

/** drive the right arm (call AFTER poseHuman, which re-writes the arm angles every frame) */
export function poseArm(h: Human, t: number) {
  const a = swingAngles(t, 'arm');
  h.shoulderR.rotation.x = a.sh;
  h.shoulderR.rotation.z = 0.12;
  h.elbowR.rotation.x = a.el;
  if (t >= 0 && t < SWING_TIME) {
    const k = (t - HIT_AT) / 0.12;
    h.torso.rotation.x -= 0.24 * Math.exp(-k * k); // lean into the blow
  }
}

/** first-person view model, parented to the camera */
export function buildViewPick(): { root: THREE.Group; set: (t: number) => void } {
  const root = new THREE.Group();
  root.position.set(0.34, -0.3, -0.5);
  const pivot = new THREE.Group();
  root.add(pivot);
  const pick = buildPickaxe();
  pick.scale.setScalar(0.9);
  pivot.add(pick);
  const fist = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), new THREE.MeshStandardMaterial({ color: '#0e7490', roughness: 0.7 }));
  pivot.add(fist);
  root.visible = false;
  root.traverse((o) => { o.frustumCulled = false; });
  const set = (t: number) => {
    const a = swingAngles(t, 'view');
    const tot = a.sh + a.el;
    pivot.rotation.set(tot - 0.2, -0.12, 0);
    pivot.position.set(0, 0, t >= 0 && t < SWING_TIME ? -Math.sin(clamp(t / SWING_TIME, 0, 1) * Math.PI) * 0.18 : 0);
  };
  set(-1);
  return { root, set };
}
