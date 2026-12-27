import { applySSS, LEAF_SSS } from './sss';
import * as THREE from 'three';
import { palmTemplates } from './beach';

export interface PalmSpot { x: number; z: number; s: number; yaw: number; y?: number }

/** one instanced trunk + one instanced frond mesh for a whole list of palms (shared by the villa district and the fuel station) */
export function makePalms(parent: THREE.Object3D, spots: PalmSpot[]) {
  if (!spots.length) return;
  const { trunk, fronds } = palmTemplates();
  const trunkMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
  const frondMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide });
  applySSS(frondMat, LEAF_SSS);
  const it = new THREE.InstancedMesh(trunk, trunkMat, spots.length);
  const ifr = new THREE.InstancedMesh(fronds, frondMat, spots.length);
  const q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3(), m = new THREE.Matrix4();
  spots.forEach((sp, i) => {
    q.setFromEuler(e.set(0, sp.yaw, 0));
    m.compose(p.set(sp.x, sp.y ?? 0, sp.z), q, s.set(sp.s, sp.s, sp.s));
    it.setMatrixAt(i, m);
    ifr.setMatrixAt(i, m);
  });
  for (const mesh of [it, ifr]) {
    mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.instanceMatrix.needsUpdate = true;
    parent.add(mesh);
  }
}
