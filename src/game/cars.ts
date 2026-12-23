import * as THREE from 'three';
import { glowTex, beamTexture } from './shared';

export const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.28, 14);
wheelGeo.rotateZ(Math.PI / 2);
export const wheelMat = new THREE.MeshStandardMaterial({ color: 0x0a0a0d, roughness: 0.9 });
export const glassMat = new THREE.MeshStandardMaterial({ color: 0x0a101c, roughness: 0.15, metalness: 0.8 });
export const headMat = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xeaf6ff, emissiveIntensity: 0.2 });
export const tailMat = new THREE.MeshStandardMaterial({ color: 0x110000, emissive: 0xff1030, emissiveIntensity: 1 });
export const playerTailMat = tailMat.clone();
export const underMats = ['#00f0ff', '#ff2bd6', '#8b5cf6'].map(
  (c) =>
    new THREE.MeshBasicMaterial({
      map: glowTex, color: c, transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
    })
);
export const beamMat = new THREE.MeshBasicMaterial({
  map: beamTexture, color: 0xd7ecff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
  polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
});
export const trafficColors = ['#7c3aed', '#0e7490', '#b45309', '#475569', '#be123c', '#1d4ed8', '#4d7c0f'].map(
  (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.4, metalness: 0.35 })
);
export const truckColors = ['#64748b', '#9a3412', '#334155', '#115e59'].map(
  (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6, metalness: 0.2 })
);

function box(w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, shadow = true) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = shadow;
  return m;
}
function addWheels(g: THREE.Group, w: number, z1: number, z2: number) {
  for (const x of [-w, w])
    for (const z of [z1, z2]) {
      const wh = new THREE.Mesh(wheelGeo, wheelMat);
      wh.position.set(x, 0.36, z);
      wh.castShadow = true;
      g.add(wh);
    }
}
function addUnder(g: THREE.Group, w: number, l: number, mat: THREE.Material) {
  const u = new THREE.Mesh(new THREE.PlaneGeometry(w, l), mat);
  u.rotation.x = -Math.PI / 2;
  u.position.y = 0.09;
  u.renderOrder = 5;
  g.add(u);
}

export function buildSedan(bodyMat: THREE.Material, tail: THREE.Material, withUnder: boolean, underMat?: THREE.Material) {
  const g = new THREE.Group();
  g.add(box(1.9, 0.5, 4.3, bodyMat, 0, 0.62, 0));
  g.add(box(1.6, 0.46, 2.0, glassMat, 0, 1.1, 0.25));
  const roof = box(1.5, 0.05, 1.6, bodyMat, 0, 1.35, 0.25);
  roof.name = 'roof'; // hidden while the cockpit camera sits inside the cabin
  g.add(roof);
  g.add(box(1.7, 0.1, 0.06, tail, 0, 0.74, 2.16, false));
  g.add(box(0.45, 0.14, 0.06, headMat, -0.68, 0.66, -2.16, false), box(0.45, 0.14, 0.06, headMat, 0.68, 0.66, -2.16, false));
  addWheels(g, 0.95, -1.4, 1.4);
  if (withUnder && underMat) addUnder(g, 3.0, 5.6, underMat);
  return g;
}

export function buildTruck(bodyMat: THREE.Material, tail: THREE.Material) {
  const g = new THREE.Group();
  g.add(box(2.5, 2.7, 5.6, bodyMat, 0, 2.0, 1.2));
  g.add(box(2.3, 1.9, 1.9, bodyMat, 0, 1.55, -2.7));
  g.add(box(2.1, 0.7, 0.06, glassMat, 0, 2.0, -3.66, false));
  g.add(box(0.5, 0.18, 0.06, tail, -0.9, 0.75, 4.02, false), box(0.5, 0.18, 0.06, tail, 0.9, 0.75, 4.02, false));
  g.add(box(0.4, 0.16, 0.06, headMat, -0.8, 0.75, -3.66, false), box(0.4, 0.16, 0.06, headMat, 0.8, 0.75, -3.66, false));
  addWheels(g, 1.1, -2.6, 0.2);
  addWheels(g, 1.1, 2.6, 3.4);
  return g;
}

export function buildPlayer() {
  const player = new THREE.Group();
  const body = new THREE.MeshStandardMaterial({ color: 0xc0134f, roughness: 0.28, metalness: 0.5 });
  player.add(buildSedan(body, playerTailMat, false));
  player.add(box(1.8, 0.07, 0.5, body, 0, 1.2, 1.95));
  player.add(box(0.08, 0.3, 0.1, body, -0.6, 1.05, 1.95), box(0.08, 0.3, 0.1, body, 0.6, 1.05, 1.95));
  const ug = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 6.0), underMats[0]);
  ug.rotation.x = -Math.PI / 2;
  ug.position.y = 0.09;
  ug.renderOrder = 5;
  player.add(ug);
  const beam = new THREE.Mesh(new THREE.PlaneGeometry(9, 36), beamMat);
  beam.rotation.x = -Math.PI / 2;
  beam.position.set(0, 0.1, -20.5);
  beam.renderOrder = 6;
  player.add(beam);
  return player;
}
