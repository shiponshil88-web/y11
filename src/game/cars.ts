import * as THREE from 'three';
import { glowTex, beamTexture } from './shared';
import { buildPlayerCar } from './playerCar';

const WHEEL_R = 0.36;
export const wheelGeo = new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 0.28, 14);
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
/* soft dark contact shadow: radial-gradient texture on a MeshBasicMaterial plane that sits just above the road */
function shadowTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d')!;
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(0,0,0,1)');
  gr.addColorStop(0.45, 'rgba(0,0,0,.85)');
  gr.addColorStop(0.75, 'rgba(0,0,0,.35)');
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(cv);
}
export const contactShadowMat = new THREE.MeshBasicMaterial({
  map: shadowTexture(), color: 0x000000, transparent: true, opacity: 0.75, depthWrite: false,
  polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
});
function addContactShadow(g: THREE.Group, w: number, l: number, zc = 0) {
  const s = new THREE.Mesh(new THREE.PlaneGeometry(w, l), contactShadowMat);
  s.rotation.x = -Math.PI / 2;
  s.position.set(0, 0.02, zc);
  s.renderOrder = 4;
  s.name = 'contactShadow';
  g.add(s);
}
// clearcoat metallic car paint: a tinted metallic base under a glossy lacquer layer
const paintMat = (c: string, rough: number, metal: number) =>
  new THREE.MeshPhysicalMaterial({ color: c, roughness: rough, metalness: metal, clearcoat: 0.9, clearcoatRoughness: 0.14, envMapIntensity: 1.1 });
export const trafficColors = ['#7c3aed', '#0e7490', '#b45309', '#475569', '#be123c', '#1d4ed8', '#4d7c0f'].map((c) => paintMat(c, 0.38, 0.55));
export const truckColors = ['#64748b', '#9a3412', '#334155', '#115e59'].map((c) => paintMat(c, 0.55, 0.3));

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
      wh.position.set(x, WHEEL_R - 0.01, z); // tyre contact patch is flush with the tarmac (y = 0)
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
  g.add(box(1.9, 0.5, 4.3, bodyMat, 0, 0.5, 0)); // chassis lowered: sits right over the wheels
  g.add(box(1.7, 0.2, 4.0, wheelMat, 0, 0.2, 0, false)); // dark under-skirt: no daylight between body and road
  g.add(box(1.6, 0.58, 2.0, glassMat, 0, 1.04, 0.25)); // cabin keeps its original height (cockpit camera), stretched down to the chassis
  const roof = box(1.5, 0.05, 1.6, bodyMat, 0, 1.35, 0.25);
  roof.name = 'roof'; // hidden while the cockpit camera sits inside the cabin
  g.add(roof);
  g.add(box(1.7, 0.1, 0.06, tail, 0, 0.62, 2.16, false));
  g.add(box(0.45, 0.14, 0.06, headMat, -0.68, 0.54, -2.16, false), box(0.45, 0.14, 0.06, headMat, 0.68, 0.54, -2.16, false));
  addWheels(g, 0.95, -1.4, 1.4);
  addContactShadow(g, 3.1, 5.9);
  if (withUnder && underMat) addUnder(g, 3.0, 5.6, underMat);
  return g;
}

export function buildTruck(bodyMat: THREE.Material, tail: THREE.Material) {
  const g = new THREE.Group();
  g.add(box(2.5, 2.7, 5.6, bodyMat, 0, 1.85, 1.2));
  g.add(box(2.3, 1.9, 1.9, bodyMat, 0, 1.4, -2.7));
  g.add(box(2.2, 0.6, 7.6, wheelMat, 0, 0.4, 0.4, false)); // dark chassis rail
  g.add(box(2.1, 0.7, 0.06, glassMat, 0, 1.85, -3.66, false));
  g.add(box(0.5, 0.18, 0.06, tail, -0.9, 0.65, 4.02, false), box(0.5, 0.18, 0.06, tail, 0.9, 0.65, 4.02, false));
  g.add(box(0.4, 0.16, 0.06, headMat, -0.8, 0.65, -3.66, false), box(0.4, 0.16, 0.06, headMat, 0.8, 0.65, -3.66, false));
  addWheels(g, 1.1, -2.6, 0.2);
  addWheels(g, 1.1, 2.6, 3.4);
  addContactShadow(g, 3.6, 9.4, 0.4);
  return g;
}

export function buildPlayer() {
  const player = new THREE.Group();
  // true-to-scale 4-door sports sedan (see playerCar.ts); it brings its own wheels, glass and contact shadow
  player.add(buildPlayerCar({ head: headMat, tail: playerTailMat, shadow: contactShadowMat }));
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
