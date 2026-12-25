import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/** geometry accumulator: one merged mesh per material */
export class Bucket {
  private m = new Map<THREE.Material, THREE.BufferGeometry[]>();
  add(mat: THREE.Material, g: THREE.BufferGeometry) {
    let l = this.m.get(mat);
    if (!l) this.m.set(mat, (l = []));
    l.push(g);
  }
  box(mat: THREE.Material, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) {
    const g = new THREE.BoxGeometry(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0));
    g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    this.add(mat, g);
  }
  /** box whose UVs are in world metres / `tile` (tiling floor textures on arbitrary sizes) */
  texBox(mat: THREE.Material, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, tile: number) {
    const sx = Math.abs(x1 - x0), sy = Math.abs(y1 - y0), sz = Math.abs(z1 - z0);
    const g = new THREE.BoxGeometry(sx, sy, sz);
    const uv = g.attributes.uv as THREE.BufferAttribute;
    const dims: [number, number][] = [[sz, sy], [sz, sy], [sx, sz], [sx, sz], [sx, sy], [sx, sy]];
    for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) { const i = f * 4 + k; uv.setXY(i, (uv.getX(i) * dims[f][0]) / tile, (uv.getY(i) * dims[f][1]) / tile); }
    g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    this.add(mat, g);
  }
  /** soft upholstered block (centre + size), optional lean about X; UVs tiled per metre / tile */
  rbox(mat: THREE.Material, cx: number, cy: number, cz: number, w: number, h: number, d: number, r: number, rotX = 0, tile = 0) {
    const g = new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001));
    if (tile > 0) { const uv = g.attributes.uv as THREE.BufferAttribute; for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * Math.max(w, d)) / tile, (uv.getY(i) * Math.max(h, d)) / tile); }
    if (rotX) g.rotateX(rotX);
    g.translate(cx, cy, cz);
    this.add(mat, g);
  }
  cyl(mat: THREE.Material, x: number, z: number, r: number, y0: number, y1: number, seg = 12, r1 = r) {
    const g = new THREE.CylinderGeometry(r1, r, y1 - y0, seg);
    g.translate(x, (y0 + y1) / 2, z);
    this.add(mat, g);
  }
  sphere(mat: THREE.Material, x: number, y: number, z: number, r: number, sy = 1) {
    const g = new THREE.SphereGeometry(r, 10, 8);
    g.scale(1, sy, 1); g.translate(x, y, z);
    this.add(mat, g);
  }
  build(parent: THREE.Object3D, cast: boolean, recv: boolean, order = 0) {
    for (const [mat, geos] of this.m) {
      const g = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
      if (geos.length > 1) geos.forEach((x) => x.dispose());
      if (!g) continue;
      const mesh = new THREE.Mesh(g, mat);
      mesh.castShadow = cast; mesh.receiveShadow = recv; mesh.renderOrder = order;
      parent.add(mesh);
    }
    this.m.clear();
  }
}
