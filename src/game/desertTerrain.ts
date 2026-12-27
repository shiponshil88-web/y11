import { applySSS, SAND_SSS } from './sss';
import * as THREE from 'three';
import { terrainH, DX0, DX1, DZ } from './desertCore';
import { vnoise } from './noise';
import { clamp } from './math';

/**
 * Streamed Gulf-desert terrain: 96 m chunks (3 m / 6 m / 12 m LODs with skirts) built around the camera on demand, so the 3 km dune field costs
 * nothing until you drive there. Procedural wind-ripple normal map, golden-red vertex colours (#d98a4e .. #e8a86b).
 */
const CH = 96;
const NX0 = 0, NX1 = Math.ceil((DX1 + 520 - DX0) / CH);
const NZ0 = Math.floor(-(DZ + 520) / CH), NZ1 = Math.ceil((DZ + 520) / CH);
const VIS = 640; // chunks within this distance of the camera exist

/** seamless wind-ripple normal map: slightly sinuous asymmetric ripples + fine grain, 8 m per tile */
export function rippleNormalTex(): THREE.Texture {
  const S = 256, T = Math.PI * 2, h = new Float32Array(S * S);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S;
      const w = 0.6 * Math.sin(T * (2 * u + 3 * v)) + 0.35 * Math.sin(T * (5 * u - 2 * v + 0.3)) + 0.2 * Math.sin(T * (3 * u + 7 * v + 0.7));
      const r = Math.sin(T * (15 * u + 4 * v) + w * 2.6);
      const r2 = Math.sin(T * (5 * u + 1 * v) + w * 1.4);
      const gx = (x * 7919 + y * 104729) % 251, grain = ((gx * 2654435761) >>> 0) % 1000 / 1000;
      h[y * S + x] = Math.pow(0.5 + 0.5 * r, 1.8) * 0.55 + (0.5 + 0.5 * r2) * 0.3 + grain * 0.12;
    }
  const data = new Uint8Array(S * S * 4), k = 7.5;
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const dx = h[y * S + ((x + 1) % S)] - h[y * S + ((x + S - 1) % S)], dy = h[((y + 1) % S) * S + x] - h[((y + S - 1) % S) * S + x];
      let nx = -dx * k, ny = -dy * k, nz = 1;
      const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
      const i = (y * S + x) * 4;
      data[i] = (nx * 0.5 + 0.5) * 255; data[i + 1] = (ny * 0.5 + 0.5) * 255; data[i + 2] = (nz * 0.5 + 0.5) * 255; data[i + 3] = 255;
    }
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

const COL_LO = new THREE.Color('#d98a4e'), COL_HI = new THREE.Color('#e8a86b');

interface Chunk { mesh: THREE.Mesh; lod: number; i: number; j: number }

export class DesertTerrain {
  readonly group = new THREE.Group();
  readonly material: THREE.MeshStandardMaterial;
  private readonly chunks = new Map<number, Chunk>();
  private pending: { i: number; j: number; lod: number; d: number }[] = [];
  private lastX = 1e9; private lastZ = 1e9; private scanT = 0;
  count = 0;

  constructor(parent: THREE.Object3D) {
    const nm = rippleNormalTex();
    this.material = new THREE.MeshStandardMaterial({
      vertexColors: true, normalMap: nm, normalScale: new THREE.Vector2(0.85, 0.85), roughness: 1, metalness: 0,
      polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
    });
    applySSS(this.material, SAND_SSS);
    this.group.name = 'desertTerrain';
    parent.add(this.group);
  }

  private key = (i: number, j: number) => i * 4096 + (j - NZ0);

  private build(i: number, j: number, lod: number): THREE.Mesh {
    const n = [32, 16, 8][lod], step = CH / n, x0 = DX0 + i * CH, z0 = j * CH, W = n + 3;
    const hs = new Float32Array(W * W);
    for (let gz = 0; gz < W; gz++) for (let gx = 0; gx < W; gx++) hs[gz * W + gx] = terrainH(x0 + (gx - 1) * step, z0 + (gz - 1) * step);
    const nv = (n + 1) * (n + 1), skirtN = 4 * (n + 1), tot = nv + skirtN;
    const pos = new Float32Array(tot * 3), nor = new Float32Array(tot * 3), col = new Float32Array(tot * 3), uv = new Float32Array(tot * 2);
    const c = new THREE.Color();
    for (let gz = 0; gz <= n; gz++)
      for (let gx = 0; gx <= n; gx++) {
        const k = gz * (n + 1) + gx, hi = (gz + 1) * W + gx + 1, H = hs[hi];
        const x = x0 + gx * step, z = z0 + gz * step;
        const sx = (hs[hi - 1] - hs[hi + 1]) / (2 * step), sz = (hs[hi - W] - hs[hi + W]) / (2 * step);
        const l = Math.hypot(sx, 1, sz);
        pos[k * 3] = x; pos[k * 3 + 1] = H; pos[k * 3 + 2] = z;
        nor[k * 3] = sx / l; nor[k * 3 + 1] = 1 / l; nor[k * 3 + 2] = sz / l;
        uv[k * 2] = x / 8; uv[k * 2 + 1] = z / 8;
        const slope = Math.hypot(sx, sz);
        const t = clamp(0.12 + H / 40 + (vnoise(x * 0.025, z * 0.025) - 0.5) * 0.4 + (vnoise(x * 0.2, z * 0.2) - 0.5) * 0.1, 0, 1);
        c.copy(COL_LO).lerp(COL_HI, t);
        const lee = clamp(slope * 1.5, 0, 1);
        col[k * 3] = c.r * (1 - 0.1 * lee); col[k * 3 + 1] = c.g * (1 - 0.17 * lee); col[k * 3 + 2] = c.b * (1 - 0.24 * lee);
      }
    // skirts (hide cracks between LOD levels): the four border rows duplicated and dropped
    const drop = step * 0.9 + 2.5;
    const edge = (e: number, t: number): number => (e === 0 ? t : e === 1 ? n * (n + 1) + t : e === 2 ? t * (n + 1) : t * (n + 1) + n);
    for (let e = 0; e < 4; e++)
      for (let t = 0; t <= n; t++) {
        const src = edge(e, t), dst = nv + e * (n + 1) + t;
        pos[dst * 3] = pos[src * 3]; pos[dst * 3 + 1] = pos[src * 3 + 1] - drop; pos[dst * 3 + 2] = pos[src * 3 + 2];
        nor[dst * 3] = nor[src * 3]; nor[dst * 3 + 1] = nor[src * 3 + 1]; nor[dst * 3 + 2] = nor[src * 3 + 2];
        col[dst * 3] = col[src * 3]; col[dst * 3 + 1] = col[src * 3 + 1]; col[dst * 3 + 2] = col[src * 3 + 2];
        uv[dst * 2] = uv[src * 2]; uv[dst * 2 + 1] = uv[src * 2 + 1];
      }
    const idx: number[] = [];
    for (let gz = 0; gz < n; gz++)
      for (let gx = 0; gx < n; gx++) {
        const a = gz * (n + 1) + gx, b = a + 1, cc = a + n + 1, d = cc + 1;
        idx.push(a, cc, b, b, cc, d);
      }
    for (let e = 0; e < 4; e++)
      for (let t = 0; t < n; t++) {
        const a = edge(e, t), b = edge(e, t + 1), a2 = nv + e * (n + 1) + t, b2 = a2 + 1;
        idx.push(a, a2, b, b, a2, b2, a, b, a2, b, b2, a2); // both windings
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeBoundingSphere(); g.computeBoundingBox();
    const m = new THREE.Mesh(g, this.material);
    m.receiveShadow = true; m.castShadow = false;
    return m;
  }

  private lodFor(d: number, cur: number): number {
    if (cur === 0) return d < 300 ? 0 : d < 520 ? 1 : 2;
    if (cur === 1) return d < 215 ? 0 : d < 490 ? 1 : 2;
    return d < 400 ? (d < 215 ? 0 : 1) : 2;
  }

  /** stream chunks around (cx, cz): builds at most `budget` per call */
  update(cx: number, cz: number, dt: number, budget = 2) {
    this.scanT -= dt;
    if (this.scanT <= 0 || Math.hypot(cx - this.lastX, cz - this.lastZ) > 14) {
      this.scanT = 0.4; this.lastX = cx; this.lastZ = cz;
      this.pending.length = 0;
      const i0 = Math.max(NX0, Math.floor((cx - VIS - DX0) / CH)), i1 = Math.min(NX1, Math.floor((cx + VIS - DX0) / CH));
      const j0 = Math.max(NZ0, Math.floor((cz - VIS) / CH)), j1 = Math.min(NZ1, Math.floor((cz + VIS) / CH));
      for (let i = i0; i <= i1; i++)
        for (let j = j0; j <= j1; j++) {
          const d = Math.hypot(DX0 + (i + 0.5) * CH - cx, (j + 0.5) * CH - cz);
          if (d > VIS + 70) continue;
          const ch = this.chunks.get(this.key(i, j));
          const lod = this.lodFor(d, ch ? ch.lod : 0);
          if (!ch || ch.lod !== lod) this.pending.push({ i, j, lod, d });
        }
      this.pending.sort((a, b) => b.d - a.d); // nearest last (popped first)
      for (const [k, ch] of this.chunks) {
        const d = Math.hypot(DX0 + (ch.i + 0.5) * CH - cx, (ch.j + 0.5) * CH - cz);
        if (d > VIS + 190) { this.group.remove(ch.mesh); ch.mesh.geometry.dispose(); this.chunks.delete(k); }
      }
    }
    for (let b = 0; b < budget && this.pending.length; b++) {
      const p = this.pending.pop()!, k = this.key(p.i, p.j), old = this.chunks.get(k);
      if (old) { this.group.remove(old.mesh); old.mesh.geometry.dispose(); }
      const mesh = this.build(p.i, p.j, p.lod);
      this.group.add(mesh);
      this.chunks.set(k, { mesh, lod: p.lod, i: p.i, j: p.j });
    }
    this.count = this.chunks.size;
  }

  dispose() {
    for (const ch of this.chunks.values()) ch.mesh.geometry.dispose();
    this.chunks.clear(); this.group.removeFromParent(); this.material.dispose();
  }
}
