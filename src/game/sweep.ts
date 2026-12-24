import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeCanvas, mulberry32 } from './math';

/** position + normal only, non-indexed: any set of pieces can then be merged into one mesh */
export const plain = (g: THREE.BufferGeometry) => {
  const n = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal') n.deleteAttribute(k);
  return n;
};
export const mergePlain = (gs: THREE.BufferGeometry[]) => {
  if (!gs.length) return null;
  const m = mergeGeometries(gs.map(plain), false);
  gs.forEach((g) => g.dispose());
  return m;
};

/** a point on a path: world position + left-hand horizontal normal (looking along the direction of travel) */
export interface PathPt { x: number; y: number; z: number; nx: number; nz: number }
export type Prof = [number, number][]; // (lateral offset along the normal, height above the path)

const geoFrom = (pos: number[], uv?: number[]) => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
};

/** extrude a closed 2-D profile along a path (flat-shaded, non-indexed; use a DoubleSide material) */
export function sweep(path: PathPt[], prof: (i: number) => Prof, from = 0, to = path.length - 1): THREE.BufferGeometry {
  const pos: number[] = [];
  for (let i = from; i < to; i++) {
    const A = path[i], B = path[i + 1], pa = prof(i), pb = prof(i + 1), n = pa.length;
    for (let j = 0; j < n; j++) {
      const k = (j + 1) % n;
      const a = [A.x + A.nx * pa[j][0], A.y + pa[j][1], A.z + A.nz * pa[j][0]];
      const b = [A.x + A.nx * pa[k][0], A.y + pa[k][1], A.z + A.nz * pa[k][0]];
      const c = [B.x + B.nx * pb[k][0], B.y + pb[k][1], B.z + B.nz * pb[k][0]];
      const d = [B.x + B.nx * pb[j][0], B.y + pb[j][1], B.z + B.nz * pb[j][0]];
      pos.push(...a, ...b, ...c, ...a, ...c, ...d);
    }
  }
  return geoFrom(pos);
}

/** flat strip between two lateral offsets (top surface, normals up). uv = (lateral / tile, along / tile) */
export function ribbon(path: PathPt[], lat0: (i: number) => number, lat1: (i: number) => number, yOff: number, tile = 5, from = 0, to = path.length - 1): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [];
  let along = 0;
  for (let i = from; i < to; i++) {
    const A = path[i], B = path[i + 1];
    const len = Math.hypot(B.x - A.x, B.z - A.z);
    const a0 = lat0(i), a1 = lat1(i), b0 = lat0(i + 1), b1 = lat1(i + 1);
    const P = (p: PathPt, l: number) => [p.x + p.nx * l, p.y + yOff, p.z + p.nz * l];
    // wound so the face normal is +y when the path runs with the left normal on its left
    pos.push(...P(A, a0), ...P(A, a1), ...P(B, b1), ...P(A, a0), ...P(B, b1), ...P(B, b0));
    uv.push(a0 / tile, along / tile, a1 / tile, along / tile, b1 / tile, (along + len) / tile, a0 / tile, along / tile, b1 / tile, (along + len) / tile, b0 / tile, (along + len) / tile);
    along += len;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

/** a tapered box (rectangular cross-section changing with height), centred on (cx, cz), spanning y0..y1 through `rings` */
export function loft(cx: number, cz: number, rings: { y: number; w: number; d: number }[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const P = (r: { y: number; w: number; d: number }, sx: number, sz: number) => [cx + (sx * r.w) / 2, r.y, cz + (sz * r.d) / 2];
  const quad = (a: number[], b: number[], c: number[], d: number[]) => pos.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (let i = 0; i < rings.length - 1; i++) {
    const lo = rings[i], hi = rings[i + 1];
    quad(P(lo, 1, 1), P(lo, 1, -1), P(hi, 1, -1), P(hi, 1, 1));
    quad(P(lo, -1, -1), P(lo, -1, 1), P(hi, -1, 1), P(hi, -1, -1));
    quad(P(lo, -1, 1), P(lo, 1, 1), P(hi, 1, 1), P(hi, -1, 1));
    quad(P(lo, 1, -1), P(lo, -1, -1), P(hi, -1, -1), P(hi, 1, -1));
  }
  const top = rings[rings.length - 1];
  quad(P(top, -1, 1), P(top, -1, -1), P(top, 1, -1), P(top, 1, 1));
  return geoFrom(pos);
}

export const boxAt = (x: number, y: number, z: number, w: number, h: number, d: number) => {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return g;
};

/** asphalt: fine dark aggregate, no markings (all lines are real geometry) */
export function asphaltCanvasTex(seed = 5, rep = 1): THREE.Texture {
  const S = 256, c = makeCanvas(S, S), g = c.getContext('2d')!;
  const img = g.createImageData(S, S), d = img.data, r = mulberry32(seed);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      let v = 44 + (r() - 0.5) * 12 + Math.sin(x * 0.05 + Math.sin(y * 0.07) * 2) * 2;
      const k = r();
      if (k > 0.982) v += 34 + r() * 36; else if (k < 0.01) v -= 14;
      const i = (y * S + x) * 4;
      d[i] = v; d[i + 1] = v + 1; d[i + 2] = v + 4; d[i + 3] = 255;
    }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rep, rep);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
