/**
 * SOLID THINGS ON THE ISLAND (the only collision left in the open-world forest): tree trunks, large boulders / rock spires,
 * big river stones and bridge railings. One spatial-hashed signed-distance field, exposed as a single city `Obstacle`.
 * Everything is a capsule (segment + radius); trunks / boulders are zero-length segments.
 */
export interface Capsule { x0: number; z0: number; x1: number; z1: number; r: number }

export class ColliderField {
  private readonly cell = 8;
  private readonly grid = new Map<number, number[]>();
  private readonly d: number[] = [];
  private n = 0;
  minx = 1e9; maxx = -1e9; minz = 1e9; maxz = -1e9;

  private key(cx: number, cz: number) { return (cx + 2048) * 4096 + (cz + 2048); }

  add(c: Capsule) {
    const id = this.n++;
    this.d.push(c.x0, c.z0, c.x1, c.z1, c.r);
    const pad = c.r;
    const a = Math.floor((Math.min(c.x0, c.x1) - pad) / this.cell), b = Math.floor((Math.max(c.x0, c.x1) + pad) / this.cell);
    const e = Math.floor((Math.min(c.z0, c.z1) - pad) / this.cell), f = Math.floor((Math.max(c.z0, c.z1) + pad) / this.cell);
    for (let i = a; i <= b; i++) for (let j = e; j <= f; j++) {
      const k = this.key(i, j);
      let arr = this.grid.get(k);
      if (!arr) this.grid.set(k, (arr = []));
      arr.push(id);
    }
    this.minx = Math.min(this.minx, c.x0, c.x1) - pad; this.maxx = Math.max(this.maxx, c.x0, c.x1) + pad;
    this.minz = Math.min(this.minz, c.z0, c.z1) - pad; this.maxz = Math.max(this.maxz, c.z0, c.z1) + pad;
  }
  get count() { return this.n; }

  /** signed distance to the nearest solid (positive = free; ~ 40 when nothing is near) */
  sd = (x: number, z: number): number => {
    const cx = Math.floor(x / this.cell), cz = Math.floor(z / this.cell);
    let best = 40;
    for (let i = cx - 1; i <= cx + 1; i++)
      for (let j = cz - 1; j <= cz + 1; j++) {
        const arr = this.grid.get(this.key(i, j));
        if (!arr) continue;
        for (const id of arr) {
          const o = id * 5, d = this.d;
          const x0 = d[o], z0 = d[o + 1], vx = d[o + 2] - x0, vz = d[o + 3] - z0;
          const l2 = vx * vx + vz * vz;
          let t = l2 > 1e-9 ? ((x - x0) * vx + (z - z0) * vz) / l2 : 0;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const dist = Math.hypot(x - (x0 + vx * t), z - (z0 + vz * t)) - d[o + 4];
          if (dist < best) best = dist;
        }
      }
    return best;
  };
}
