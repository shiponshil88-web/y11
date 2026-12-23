import * as THREE from 'three';
import { P, NBLK, NODES, W, RF, nodeX, nodeZ, nodeOK, signalState } from './config';
import { roundedRectPoly } from './geom';
import { rand, wrapAngle } from './math';
import { buildHuman, poseHuman, randomLook, type Human } from './people';
import type { City } from './city';

/**
 * NPC pedestrians.
 *
 * Walking network (derived from the city layout - nothing in the city itself is touched):
 *   - every block gets a loop that follows its sidewalk (3.5 m in from the kerb, rounded corners included)
 *   - at every block corner the loop connects over the slip road to the corner island ("refuge")
 *   - refuges connect straight across each avenue arm along the painted zebra crossing (14..18.5 m from the node)
 * Pedestrians wait at the kerb until the avenue they want to cross has a red light (with enough red time left),
 * then cross. If a car climbs onto the sidewalk - or heads at them while they are on the road - they sprint sideways
 * out of its path, get shoved out of anything solid and rejoin their route afterwards.
 */

interface Edge { to: number; cross: number } // cross: -1 none, 0 = crossing a north-south avenue, 1 = crossing an east-west avenue
interface Vtx { x: number; z: number; kind: 0 | 1 | 2; adj: Edge[] } // kind: 0 sidewalk, 1 island, 2 refuge (crosswalk end)

export interface CarLike { x: number; z: number; yaw: number; speed: number; truck?: boolean; alive?: boolean }
export interface PedCtx {
  focus: { x: number; z: number };
  view: [number, number] | null;
  sigT: number;
  playerCar: CarLike & { vx: number; vz: number };
  cars: readonly CarLike[];
  walker: { x: number; z: number } | null;
}

interface Ped {
  h: Human; x: number; z: number; y: number; vx: number; vz: number; yaw: number;
  cur: number; nxt: number; prev: number; dx: number; dz: number; off: number; jx: number; jz: number;
  cruise: number; waiting: boolean; pendAxis: number; poll: number; waitT: number;
  flee: number; fdx: number; fdz: number; gh: number; slot: number; crossing: boolean;
}

type Threat = { x: number; z: number; sp: number; fx: number; fz: number; walk: boolean };
type Blob = [number, number, number];

const INSET = 3.5;
const REFUGE_LAT = 13.8, CROSS_AT = 16.25, ISLAND_D = 20;
const CELL = 200;
const PED_R = 0.3;

export class Pedestrians {
  /** lightweight view for the minimaps */
  list: { x: number; z: number }[] = [];
  private V: Vtx[] = [];
  private cells = new Map<string, number[]>();
  private peds: Ped[] = [];
  private frame = 0;
  private time = 0;
  private threats: Threat[] = [];
  private blobs: Blob[] = [];

  constructor(scene: THREE.Scene, private city: Pick<City, 'groundH' | 'obstacles'>, count: number, focus: { x: number; z: number }) {
    this.buildGraph();
    for (let i = 0; i < count; i++) {
      const h = buildHuman(randomLook());
      scene.add(h.root);
      const p: Ped = {
        h, x: 0, z: 0, y: 0, vx: 0, vz: 0, yaw: 0, cur: 0, nxt: 0, prev: -1, dx: 0, dz: 0, off: 0, jx: 0, jz: 0,
        cruise: 1.3, waiting: false, pendAxis: 0, poll: 0, waitT: 0, flee: 0, fdx: 0, fdz: 0, gh: 0, slot: i, crossing: false,
      };
      this.peds.push(p);
      this.list.push(p);
      this.respawn(p, focus, null, 18, 175);
    }
  }

  /* ---------------------------------------------------------------- walking network */
  private addV(x: number, z: number, kind: 0 | 1 | 2) {
    this.V.push({ x, z, kind, adj: [] });
    const id = this.V.length - 1;
    const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
    const c = this.cells.get(key);
    if (c) c.push(id); else this.cells.set(key, [id]);
    return id;
  }
  private link(a: number, b: number, cross = -1) {
    this.V[a].adj.push({ to: b, cross });
    this.V[b].adj.push({ to: a, cross });
  }
  private buildGraph() {
    const HB = P / 2 - W;
    const corner = new Map<string, number>(); // `${bi},${bj},${ci}` -> id of the corner-arc midpoint (the diagonal)
    for (let bi = 0; bi < NBLK; bi++)
      for (let bj = 0; bj < NBLK; bj++) {
        const cx = nodeX(bi) + P / 2, cz = nodeZ(bj) + P / 2;
        const poly = roundedRectPoly(cx, cz, HB - INSET, HB - INSET, RF - INSET, 6); // 4 corners x 7 points
        const ids = poly.map(([x, z]) => this.addV(x, z, 0));
        for (let k = 0; k < ids.length; k++) this.link(ids[k], ids[(k + 1) % ids.length]);
        for (let ci = 0; ci < 4; ci++) corner.set(`${bi},${bj},${ci}`, ids[ci * 7 + 3]);
      }
    const hasBlock = (i: number, j: number, sx: number, sz: number) => {
      const bi = i + (sx > 0 ? 0 : -1), bj = j + (sz > 0 ? 0 : -1);
      return bi >= 0 && bi < NBLK && bj >= 0 && bj < NBLK;
    };
    // roundedRectPoly corner order: 0 = (+x,+z), 1 = (-x,+z), 2 = (-x,-z), 3 = (+x,-z) of the block
    const ciOf = (sx: number, sz: number) => { const bx = -sx, bz = -sz; return bx > 0 ? (bz > 0 ? 0 : 3) : bz > 0 ? 1 : 2; };
    const refZ = new Map<string, number>(), refX = new Map<string, number>();
    for (let i = 0; i < NODES; i++)
      for (let j = 0; j < NODES; j++)
        for (const sx of [1, -1])
          for (const sz of [1, -1]) {
            if (!hasBlock(i, j, sx, sz)) continue;
            const bi = i + (sx > 0 ? 0 : -1), bj = j + (sz > 0 ? 0 : -1);
            const s = corner.get(`${bi},${bj},${ciOf(sx, sz)}`)!;
            const nx = nodeX(i), nz = nodeZ(j);
            const isl = this.addV(nx + ISLAND_D * sx, nz + ISLAND_D * sz, 1);
            this.link(s, isl);
            if (nodeOK(i, j + sz)) { // avenue arm runs along z; the zebra crosses it walking in x
              const r = this.addV(nx + REFUGE_LAT * sx, nz + CROSS_AT * sz, 2);
              this.link(isl, r);
              refZ.set(`${i},${j},${sx},${sz}`, r);
            }
            if (nodeOK(i + sx, j)) { // avenue arm runs along x; the zebra crosses it walking in z
              const r = this.addV(nx + CROSS_AT * sx, nz + REFUGE_LAT * sz, 2);
              this.link(isl, r);
              refX.set(`${i},${j},${sx},${sz}`, r);
            }
          }
    for (const [k, a] of refZ) {
      const [i, j, sx, sz] = k.split(',').map(Number);
      if (sx < 0) continue;
      const b = refZ.get(`${i},${j},${-sx},${sz}`);
      if (b !== undefined) this.link(a, b, 0);
    }
    for (const [k, a] of refX) {
      const [i, j, sx, sz] = k.split(',').map(Number);
      if (sz < 0) continue;
      const b = refX.get(`${i},${j},${sx},${-sz}`);
      if (b !== undefined) this.link(a, b, 1);
    }
  }

  /* ---------------------------------------------------------------- spawning / routing */
  private respawn(p: Ped, focus: { x: number; z: number }, view: [number, number] | null, minD: number, maxD: number) {
    const cx = Math.floor(focus.x / CELL), cz = Math.floor(focus.z / CELL);
    const cand: number[] = [];
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++) {
        const c = this.cells.get(`${cx + a},${cz + b}`);
        if (!c) continue;
        for (const id of c) {
          const v = this.V[id];
          if (v.kind === 2) continue;
          const d = Math.hypot(v.x - focus.x, v.z - focus.z);
          if (d < minD || d > maxD) continue;
          if (view && d < 150 && ((v.x - focus.x) * view[0] + (v.z - focus.z) * view[1]) / d > 0.3) continue;
          cand.push(id);
        }
      }
    if (!cand.length) { // nothing valid right now (e.g. far outside the city): park out of sight and retry later
      p.h.root.visible = false; p.x = 1e5; p.z = 1e5;
      return;
    }
    const id = cand[Math.floor(Math.random() * cand.length)];
    const v = this.V[id];
    const e = v.adj[Math.floor(Math.random() * v.adj.length)];
    p.cur = id; p.nxt = e.to; p.prev = -1;
    p.cruise = Math.random() < 0.1 ? rand(2.8, 3.6) : rand(1.25, 1.95);
    p.off = (Math.random() < 0.5 ? 1 : -1) * rand(0.5, 2.2);
    p.jx = rand(-0.7, 0.7); p.jz = rand(-0.7, 0.7);
    p.x = v.x + p.jx * 0.5; p.z = v.z + p.jz * 0.5;
    p.vx = p.vz = 0; p.flee = 0; p.waiting = false; p.waitT = 0; p.poll = 0;
    p.crossing = e.cross >= 0;
    this.setDest(p);
    p.yaw = Math.atan2(-(p.dx - p.x), -(p.dz - p.z));
    p.gh = this.city.groundH(p.x, p.z); p.y = p.gh;
    p.h.root.visible = true;
  }

  private setDest(p: Ped) {
    const a = this.V[p.cur], b = this.V[p.nxt];
    let tx = b.x, tz = b.z;
    if (b.kind === 0) { // keep to one side of the walkway so opposing streams pass each other
      const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
      tx += (-dz / l) * p.off; tz += (dx / l) * p.off;
    } else { tx += p.jx; tz += p.jz; }
    p.dx = tx; p.dz = tz;
  }

  /** the avenue is safe to cross when its light is red now and stays red for the whole crossing */
  private canCross(axis: number, sigT: number) {
    const a = signalState(sigT), b = signalState(sigT + 15.5);
    return axis === 0 ? a.ns === 2 && b.ns === 2 : a.ew === 2 && b.ew === 2;
  }

  /** arrived at p.nxt: pick the next edge (or stand and wait at the kerb) */
  private arrive(p: Ped, sigT: number) {
    p.prev = p.cur; p.cur = p.nxt;
    const here = this.V[p.cur];
    let opts = here.adj.filter((e) => e.to !== p.prev);
    if (!opts.length) opts = here.adj;
    const wts = opts.map((e) => {
      const k = this.V[e.to].kind;
      if (here.kind === 0) return k === 0 ? 5 : 0.8;
      if (here.kind === 1) return k === 2 ? 1.2 : 0.35;
      return e.cross >= 0 ? 2.5 : 0.4;
    });
    let r = Math.random() * wts.reduce((a, b) => a + b, 0), pick = opts[0];
    for (let i = 0; i < opts.length; i++) { r -= wts[i]; if (r <= 0) { pick = opts[i]; break; } }
    p.nxt = pick.to;
    if (pick.cross >= 0 && !this.canCross(pick.cross, sigT)) {
      p.waiting = true; p.pendAxis = pick.cross; p.waitT = 0; p.poll = 0; p.crossing = false;
      return;
    }
    p.crossing = pick.cross >= 0;
    if (here.kind === 0 && Math.random() < 0.5) p.off = (Math.random() < 0.5 ? 1 : -1) * rand(0.5, 2.2);
    this.setDest(p);
  }

  /* ---------------------------------------------------------------- per frame */
  update(dt: number, ctx: PedCtx) {
    this.frame++;
    this.time += dt;
    const focus = ctx.focus;
    this.buildThreats(ctx);

    for (const p of this.peds) {
      const dF = Math.hypot(p.x - focus.x, p.z - focus.z);
      if (dF > 235) {
        p.h.root.visible = false;
        if (this.frame % 8 === p.slot % 8) this.respawn(p, focus, ctx.view, 55, 200);
        continue;
      }
      const near = dF < 150;
      if (near || this.frame % 4 === p.slot % 4) p.gh += (this.city.groundH(p.x, p.z) - p.gh) * Math.min(1, dt * (near ? 30 : 120));
      p.y = p.gh;

      // ---- danger: cars on the walkway, or cars bearing down on a pedestrian who is on the road
      const onRoad = p.gh < 0.05;
      let sx = 0, sz = 0;
      for (const t of this.threats) {
        const rx = p.x - t.x, rz = p.z - t.z;
        if (rx > 42 || rx < -42 || rz > 42 || rz < -42) continue;
        if (!t.walk && !onRoad) continue;
        const along = rx * t.fx + rz * t.fz;
        const lat = -rx * t.fz + rz * t.fx; // car's right-hand axis is (-fz, fx)
        const d = Math.hypot(rx, rz);
        const inPath = t.sp > 1.5 && along > -2.6 && along < 2.4 + t.sp * 0.95 && Math.abs(lat) < 2.7 + Math.max(0, along) * 0.05;
        if (inPath || (d < 3.4 && t.sp > 0.8)) {
          let sgn = Math.sign(lat);
          if (Math.abs(lat) < 0.25) sgn = p.slot % 2 ? 1 : -1;
          let ex = -t.fz * sgn, ez = t.fx * sgn; // sidestep across the car's path ...
          if (d < 3.4) { ex += (rx / (d || 1)) * 0.9; ez += (rz / (d || 1)) * 0.9; } // ... and away from it if it is right on top of us
          const l = Math.hypot(ex, ez) || 1;
          sx += ex / l; sz += ez / l;
        }
      }
      if (sx || sz) {
        const l = Math.hypot(sx, sz);
        p.fdx = sx / l; p.fdz = sz / l; p.flee = 1.1;
      }
      if (ctx.walker) { // be polite to the player on foot
        const wx = p.x - ctx.walker.x, wz = p.z - ctx.walker.z, wd = Math.hypot(wx, wz);
        if (wd < 0.85 && wd > 1e-3) { p.x += (wx / wd) * (0.85 - wd) * 0.6; p.z += (wz / wd) * (0.85 - wd) * 0.6; }
      }

      // ---- desired velocity
      let tvx = 0, tvz = 0;
      if (p.flee > 0) {
        p.flee -= dt;
        tvx = p.fdx * 5.3; tvz = p.fdz * 5.3;
      } else if (p.waiting) {
        p.poll += dt; p.waitT += dt;
        if (p.poll > 0.3) {
          p.poll = 0;
          if (this.canCross(p.pendAxis, ctx.sigT)) { p.waiting = false; p.crossing = true; this.setDest(p); }
          else if (p.waitT > 40) { // lost patience: walk back the way we came
            p.waiting = false; p.crossing = false;
            if (p.prev >= 0) { p.nxt = p.prev; }
            this.setDest(p);
          }
        }
        const tgt = this.V[p.nxt];
        p.yaw += wrapAngle(Math.atan2(-(tgt.x - p.x), -(tgt.z - p.z)) - p.yaw) * Math.min(1, dt * 4);
      } else {
        if (Math.hypot(p.dx - p.x, p.dz - p.z) < 1.0) this.arrive(p, ctx.sigT);
        if (!p.waiting) {
          const ddx = p.dx - p.x, ddz = p.dz - p.z, d2 = Math.hypot(ddx, ddz) || 1;
          const sp = p.crossing ? Math.max(p.cruise, 1.7) : p.cruise;
          tvx = (ddx / d2) * sp; tvz = (ddz / d2) * sp;
        }
      }
      const kk = 1 - Math.exp(-dt * (p.flee > 0 ? 14 : 7));
      p.vx += (tvx - p.vx) * kk; p.vz += (tvz - p.vz) * kk;
      p.x += p.vx * dt; p.z += p.vz * dt;

      // ---- solid things: cars always, buildings while scattering
      for (const [bx, bz, br] of this.blobs) {
        const ox = p.x - bx, oz = p.z - bz;
        if (ox > 4 || ox < -4 || oz > 4 || oz < -4) continue;
        const d = Math.hypot(ox, oz), min = br + PED_R;
        if (d < min) {
          if (d > 1e-4) { p.x += (ox / d) * (min - d); p.z += (oz / d) * (min - d); }
          else p.x += min;
        }
      }
      if (p.flee > 0) this.pushOutOfWorld(p);

      const spd = Math.hypot(p.vx, p.vz);
      if (spd > 0.35 && !p.waiting) p.yaw += wrapAngle(Math.atan2(-p.vx, -p.vz) - p.yaw) * Math.min(1, dt * (p.flee > 0 ? 14 : 7));

      // ---- visuals
      const r = p.h.root;
      r.visible = true;
      r.position.set(p.x, p.y, p.z);
      r.rotation.y = p.yaw;
      poseHuman(p.h, dt, spd, false, 0, this.time + p.slot);
    }
  }

  private pushOutOfWorld(p: Ped) {
    for (let pass = 0; pass < 2; pass++)
      for (const ob of this.city.obstacles) {
        if (p.x < ob.minx - 3 || p.x > ob.maxx + 3 || p.z < ob.minz - 3 || p.z > ob.maxz + 3) continue;
        const sd = ob.sd(p.x, p.z);
        if (sd >= 0.4) continue;
        const e = 0.05;
        let nx = ob.sd(p.x + e, p.z) - ob.sd(p.x - e, p.z), nz = ob.sd(p.x, p.z + e) - ob.sd(p.x, p.z - e);
        const l = Math.hypot(nx, nz);
        if (l < 1e-6) continue;
        nx /= l; nz /= l;
        p.x += nx * (0.4 - sd); p.z += nz * (0.4 - sd);
        const vn = p.vx * nx + p.vz * nz;
        if (vn < 0) { p.vx -= vn * nx; p.vz -= vn * nz; }
        const fn = p.fdx * nx + p.fdz * nz;
        if (fn < 0) { p.fdx -= fn * nx; p.fdz -= fn * nz; }
      }
  }

  private buildThreats(ctx: PedCtx) {
    const T = this.threats; T.length = 0;
    const B = this.blobs; B.length = 0;
    const f = ctx.focus;
    const add = (c: CarLike, vx: number, vz: number) => {
      const fx = -Math.sin(c.yaw), fz = -Math.cos(c.yaw);
      T.push({ x: c.x, z: c.z, sp: Math.hypot(vx, vz), fx, fz, walk: this.city.groundH(c.x, c.z) > 0.05 });
      const offs = c.truck ? [-2.5, 0.5, 3.1] : [-1.35, 1.35];
      const r = c.truck ? 1.4 : 1.05;
      for (const lz of offs) B.push([c.x - fx * lz, c.z - fz * lz, r]);
    };
    const pc = ctx.playerCar;
    if (Math.hypot(pc.x - f.x, pc.z - f.z) < 250) add(pc, pc.vx, pc.vz);
    for (const c of ctx.cars) {
      if (c.alive === false) continue;
      if (Math.abs(c.x - f.x) > 120 || Math.abs(c.z - f.z) > 120) continue;
      add(c, -Math.sin(c.yaw) * c.speed, -Math.cos(c.yaw) * c.speed);
    }
  }
}
