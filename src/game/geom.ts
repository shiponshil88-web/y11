import * as THREE from 'three';
import { clamp } from './math';

export type Pt = [number, number];

export function arcPts(cx: number, cz: number, r: number, a0: number, a1: number, n: number): Pt[] {
  const out: Pt[] = [];
  for (let k = 0; k <= n; k++) {
    const a = a0 + ((a1 - a0) * k) / n;
    out.push([cx + r * Math.cos(a), cz + r * Math.sin(a)]);
  }
  return out;
}

/** Rounded rectangle polygon (corner radius r) */
export function roundedRectPoly(cx: number, cz: number, hx: number, hz: number, r: number, seg = 8): Pt[] {
  const pts: Pt[] = [];
  const cs: [number, number, number][] = [
    [cx + hx - r, cz + hz - r, 0],
    [cx - hx + r, cz + hz - r, Math.PI / 2],
    [cx - hx + r, cz - hz + r, Math.PI],
    [cx + hx - r, cz - hz + r, Math.PI * 1.5],
  ];
  for (const [ax, az, a0] of cs) pts.push(...arcPts(ax, az, r, a0, a0 + Math.PI / 2, seg));
  return pts;
}

/** Fillet selected corners of a polygon. radii[i] === 0 keeps the vertex sharp. */
export function roundedPolygon(v: Pt[], radii: number[], seg = 6): Pt[] {
  const out: Pt[] = [];
  const n = v.length;
  for (let i = 0; i < n; i++) {
    const p0 = v[(i + n - 1) % n], p1 = v[i], p2 = v[(i + 1) % n];
    const r = radii[i];
    if (!r) {
      out.push(p1);
      continue;
    }
    let d1x = p0[0] - p1[0], d1z = p0[1] - p1[1];
    let d2x = p2[0] - p1[0], d2z = p2[1] - p1[1];
    const l1 = Math.hypot(d1x, d1z), l2 = Math.hypot(d2x, d2z);
    d1x /= l1; d1z /= l1; d2x /= l2; d2z /= l2;
    const cosT = clamp(d1x * d2x + d1z * d2z, -1, 1);
    const th = Math.acos(cosT);
    if (th < 0.02 || th > Math.PI - 0.02) { out.push(p1); continue; }
    let t = r / Math.tan(th / 2);
    const tmax = Math.min(l1, l2) * 0.5;
    let rr = r;
    if (t > tmax) { t = tmax; rr = t * Math.tan(th / 2); }
    const t1: Pt = [p1[0] + d1x * t, p1[1] + d1z * t];
    const t2: Pt = [p1[0] + d2x * t, p1[1] + d2z * t];
    let bx = d1x + d2x, bz = d1z + d2z;
    const bl = Math.hypot(bx, bz);
    bx /= bl; bz /= bl;
    const cd = rr / Math.sin(th / 2);
    const cx = p1[0] + bx * cd, cz = p1[1] + bz * cd;
    const a1 = Math.atan2(t1[1] - cz, t1[0] - cx);
    const a2 = Math.atan2(t2[1] - cz, t2[0] - cx);
    let da = a2 - a1;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    for (let k = 0; k <= seg; k++) {
      const a = a1 + (da * k) / seg;
      out.push([cx + rr * Math.cos(a), cz + rr * Math.sin(a)]);
    }
  }
  return dedupe(out);
}

export function dedupe(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-3) out.push(p);
  }
  const a = out[0], b = out[out.length - 1];
  if (out.length > 2 && Math.hypot(a[0] - b[0], a[1] - b[1]) <= 1e-3) out.pop();
  return out;
}

/** signed distance to polygon (negative inside) */
export function sdPoly(px: number, pz: number, v: Pt[]): number {
  let d = (px - v[0][0]) ** 2 + (pz - v[0][1]) ** 2;
  let s = 1;
  for (let i = 0, j = v.length - 1; i < v.length; j = i, i++) {
    const ex = v[j][0] - v[i][0], ez = v[j][1] - v[i][1];
    const wx = px - v[i][0], wz = pz - v[i][1];
    const t = clamp((wx * ex + wz * ez) / (ex * ex + ez * ez), 0, 1);
    const bx = wx - ex * t, bz = wz - ez * t;
    d = Math.min(d, bx * bx + bz * bz);
    const c1 = pz >= v[i][1], c2 = pz < v[j][1], c3 = ex * wz > ez * wx;
    if ((c1 && c2 && c3) || (!c1 && !c2 && !c3)) s = -s;
  }
  return s * Math.sqrt(d);
}

export function sdRoundBox(px: number, pz: number, cx: number, cz: number, hx: number, hz: number, r: number): number {
  const qx = Math.abs(px - cx) - hx + r, qz = Math.abs(pz - cz) - hz + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - r;
}

export function sdSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const pax = px - ax, paz = pz - az, bax = bx - ax, baz = bz - az;
  const h = clamp((pax * bax + paz * baz) / (bax * bax + baz * baz), 0, 1);
  return Math.hypot(pax - bax * h, paz - baz * h);
}

/** Extrude a footprint (x,z polygon) upward by h. Optional holes. Result lies on y = 0..h */
export function extrudePoly(pts: Pt[], h: number, holes: Pt[][] = []): THREE.BufferGeometry {
  const shape = new THREE.Shape(pts.map((p) => new THREE.Vector2(p[0], -p[1])));
  for (const hole of holes) shape.holes.push(new THREE.Path(hole.map((p) => new THREE.Vector2(p[0], -p[1]))));
  const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 1, steps: 1 });
  g.rotateX(-Math.PI / 2);
  return g;
}

/**
 * Low kerb slab with a straight (linear) bevel ramp all the way round: height 0 at the polygon outline,
 * full height `h` once `ramp` metres inside it (and `ramp` metres further out around holes).
 * Lies on y = 0..h (a hidden mirror half sits below y = 0, under the road surface).
 */
export function extrudeRamp(pts: Pt[], h: number, ramp: number, holes: Pt[][] = []): THREE.BufferGeometry {
  const shape = new THREE.Shape(pts.map((p) => new THREE.Vector2(p[0], -p[1])));
  for (const hole of holes) shape.holes.push(new THREE.Path(hole.map((p) => new THREE.Vector2(p[0], -p[1]))));
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: 0, bevelEnabled: true, bevelThickness: h, bevelSize: ramp, bevelOffset: -ramp, bevelSegments: 1, curveSegments: 1, steps: 1,
  });
  g.rotateX(-Math.PI / 2);
  return g;
}

/** Accumulates flat (y = const) triangles for road paint. */
export class MarkBuilder {
  pos: number[] = [];
  constructor(public y: number) {}
  tri(ax: number, az: number, bx: number, bz: number, cx: number, cz: number) {
    this.pos.push(ax, this.y, az, bx, this.y, bz, cx, this.y, cz);
  }
  quad(a: Pt, b: Pt, c: Pt, d: Pt) {
    this.tri(a[0], a[1], b[0], b[1], c[0], c[1]);
    this.tri(a[0], a[1], c[0], c[1], d[0], d[1]);
  }
  /** ribbon along a polyline with given width */
  ribbon(line: Pt[], width: number) {
    const hw = width / 2;
    for (let i = 0; i < line.length - 1; i++) {
      const [x0, z0] = line[i], [x1, z1] = line[i + 1];
      const dx = x1 - x0, dz = z1 - z0;
      const l = Math.hypot(dx, dz) || 1;
      const nx = (-dz / l) * hw, nz = (dx / l) * hw;
      this.quad([x0 + nx, z0 + nz], [x1 + nx, z1 + nz], [x1 - nx, z1 - nz], [x0 - nx, z0 - nz]);
    }
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.computeVertexNormals(); // markings are lit (matte paint)
    return g;
  }
}
