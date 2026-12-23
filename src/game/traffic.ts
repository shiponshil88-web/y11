import * as THREE from 'three';
import {
  W, RF, LANE_O, STOP_D, P, DIRV, DIR_YAW, nodeX, nodeZ, nodeOK, slipExists, NODES,
} from './config';
import { clamp, pick, rand } from './math';
import { buildSedan, buildTruck, tailMat, trafficColors, truckColors, underMats } from './cars';

type Turn = 'S' | 'R' | 'L';
interface ArcG {
  cx: number; cz: number; r: number; fx: number; fz: number; sx: number; sz: number;
  newDir: number; ex: number; ez: number; phi: number; newLane: number;
}
export interface AICar {
  truck: boolean; len: number; w: number; group: THREE.Group;
  x: number; z: number; yaw: number; speed: number; cruise: number;
  mode: 'line' | 'arc'; dir: number; lane: number; o: number; ni: number; nj: number; turn: Turn;
  arc: ArcG | null; stall: number; ghost: number; nm: number; alive: boolean; slipping: boolean;
}

export interface PlayerState { x: number; z: number; yaw: number; vx: number; vz: number; speed: number }
export interface TrafficCtx {
  player: PlayerState;
  /** where spawning / recycling is centred (the character while on foot); defaults to the player car */
  focus?: { x: number; z: number };
  collide: boolean;
  light: (dir: number) => number;
  view: [number, number];
  onHit: (car: AICar, nx: number, nz: number, pen: number, avx: number, avz: number) => void;
  onNear: (car: AICar) => void;
}

type Circ = [number, number, number];
const carCircles = (x: number, z: number, yaw: number, truck: boolean): Circ[] => {
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  const offs = truck ? [-2.5, 0.5, 3.1] : [-1.35, 1.35];
  const r = truck ? 1.4 : 1.05;
  return offs.map((lz) => [x - fx * lz, z - fz * lz, r] as Circ);
};

function arcGeom(dir: number, ni: number, nj: number, kind: 'R' | 'L', o: number): ArcG {
  const F = DIRV[dir], Rt = DIRV[(dir + 1) % 4], Lf = DIRV[(dir + 3) % 4];
  const nx = nodeX(ni), nz = nodeZ(nj);
  const right = kind === 'R';
  const r = right ? RF + W - o : W + o;
  const back = right ? W + RF : W;
  const side = right ? Rt : Lf;
  const p0x = nx - F[0] * back + Rt[0] * o, p0z = nz - F[1] * back + Rt[1] * o;
  const cx = p0x + side[0] * r, cz = p0z + side[1] * r;
  return {
    cx, cz, r, fx: F[0], fz: F[1], sx: side[0], sz: side[1],
    newDir: right ? (dir + 1) % 4 : (dir + 3) % 4,
    ex: cx + F[0] * r, ez: cz + F[1] * r, phi: 0, newLane: right ? 2 : 0,
  };
}
const arcPos = (a: ArcG, phi: number): [number, number] => [
  a.cx - a.sx * a.r * Math.cos(phi) + a.fx * a.r * Math.sin(phi),
  a.cz - a.sz * a.r * Math.cos(phi) + a.fz * a.r * Math.sin(phi),
];

const ZONE = W + RF + 8;

export class Traffic {
  cars: AICar[] = [];
  constructor(scene: THREE.Scene, count: number) {
    for (let i = 0; i < count; i++) {
      const truck = Math.random() < 0.16;
      const group = truck
        ? buildTruck(pick(truckColors), tailMat)
        : buildSedan(pick(trafficColors), tailMat, Math.random() < 0.5, pick(underMats));
      group.visible = false;
      scene.add(group);
      this.cars.push({
        truck, len: truck ? 7.6 : 4.3, w: truck ? 2.5 : 1.9, group, x: 0, z: 0, yaw: 0, speed: 0, cruise: 12,
        mode: 'line', dir: 0, lane: 0, o: LANE_O[0], ni: 0, nj: 0, turn: 'S', arc: null, stall: 0, ghost: 0, nm: 0,
        alive: false, slipping: false,
      });
    }
  }

  private dtn(c: AICar) {
    const d = DIRV[c.dir];
    return (nodeX(c.ni) - c.x) * d[0] + (nodeZ(c.nj) - c.z) * d[1];
  }

  /** decide what to do at the node ahead (straight / right slip road / left) and pick the lane for it */
  private plan(c: AICar): boolean {
    const d = c.dir, dv = DIRV[d], lv = DIRV[(d + 3) % 4];
    const S = nodeOK(c.ni + dv[0], c.nj + dv[1]);
    const R = slipExists(c.ni, c.nj, d);
    const L = nodeOK(c.ni + lv[0], c.nj + lv[1]);
    let m: Turn;
    if (S) m = R && Math.random() < 0.3 ? 'R' : 'S';
    else if (R && L) m = Math.random() < 0.5 ? 'R' : 'L';
    else if (R) m = 'R';
    else if (L) m = 'L';
    else return false;
    c.turn = m;
    if (m === 'R') c.lane = 2;
    else if (m === 'L') c.lane = 0;
    else if (c.lane === 2) c.lane = 1;
    return true;
  }

  private setLateral(c: AICar) {
    if (c.dir === 0) c.x = nodeX(c.ni) + c.o;
    else if (c.dir === 2) c.x = nodeX(c.ni) - c.o;
    else if (c.dir === 1) c.z = nodeZ(c.nj) + c.o;
    else c.z = nodeZ(c.nj) - c.o;
  }

  private ahead(c: AICar, d: number): [number, number] {
    const dv = DIRV[c.dir];
    if (c.mode === 'arc' && c.arc) {
      const a = c.arc;
      const rem = (Math.PI / 2 - a.phi) * a.r;
      if (d <= rem) return arcPos(a, a.phi + d / a.r);
      const nd = DIRV[a.newDir];
      return [a.ex + nd[0] * (d - rem), a.ez + nd[1] * (d - rem)];
    }
    if (c.turn === 'S') return [c.x + dv[0] * d, c.z + dv[1] * d];
    const dtn = this.dtn(c);
    const turnAt = c.turn === 'R' ? dtn - (W + RF) : dtn - W;
    if (d <= turnAt) return [c.x + dv[0] * d, c.z + dv[1] * d];
    const g = arcGeom(c.dir, c.ni, c.nj, c.turn, c.turn === 'R' ? LANE_O[2] : LANE_O[0]);
    const rem2 = d - Math.max(0, turnAt);
    const L = (Math.PI / 2) * g.r;
    if (rem2 <= L) return arcPos(g, rem2 / g.r);
    const nd = DIRV[g.newDir];
    return [g.ex + nd[0] * (rem2 - L), g.ez + nd[1] * (rem2 - L)];
  }

  /** is the lateral slot we want to slide into occupied by another car running alongside? */
  private laneBlocked(c: AICar, shift: number, cars: AICar[]) {
    const dv = DIRV[c.dir];
    const targetO = c.o + Math.sign(shift) * 2.0;
    for (const o of cars) {
      if (o === c || o.dir !== c.dir || o.mode !== 'line') continue;
      if (c.dir % 2 === 0 ? o.ni !== c.ni : o.nj !== c.nj) continue;
      if (Math.abs(o.o - targetO) > 2.3) continue;
      const lon = (o.x - c.x) * dv[0] + (o.z - c.z) * dv[1];
      if (lon > -9 && lon < 14) return true;
    }
    return false;
  }

  /** a car leaving a slip road / turn must give way to traffic arriving on the road it merges into */
  private mergeBlocked(c: AICar, cars: AICar[]) {
    const a = c.arc!;
    const nd = DIRV[a.newDir];
    for (const o of cars) {
      if (o === c || o.mode !== 'line' || o.dir !== a.newDir || o.speed < 1) continue;
      const rx = o.x - a.ex, rz = o.z - a.ez;
      const lon = rx * nd[0] + rz * nd[1];
      const lat = Math.abs(-rx * nd[1] + rz * nd[0]);
      if (lat < 2.4 && lon > -24 && lon < 2) return true;
    }
    return false;
  }

  /** spawn a car on a right-hand lane somewhere around the player */
  spawn(c: AICar, p: PlayerState, minD: number, maxD: number, view: [number, number] | null): boolean {
    for (let tries = 0; tries < 60; tries++) {
      const axis = Math.random() < 0.5 ? 0 : 1;
      const av = Math.floor(rand(0, NODES));
      const seg = Math.floor(rand(0, NODES - 1));
      const dir = axis === 0 ? (Math.random() < 0.5 ? 0 : 2) : Math.random() < 0.5 ? 1 : 3;
      const lane = Math.random() < 0.3 ? 0 : Math.random() < 0.55 ? 1 : 2;
      const t = rand(ZONE, P - ZONE);
      const o = LANE_O[lane];
      let x: number, z: number, ni: number, nj: number;
      if (axis === 0) {
        z = nodeZ(seg) + t;
        x = nodeX(av) + (dir === 0 ? o : -o);
        ni = av; nj = dir === 0 ? seg : seg + 1;
      } else {
        x = nodeX(seg) + t;
        z = nodeZ(av) + (dir === 1 ? o : -o);
        nj = av; ni = dir === 1 ? seg + 1 : seg;
      }
      const dist = Math.hypot(x - p.x, z - p.z);
      if (dist < minD || dist > maxD) continue;
      if (view && dist < 330) {
        const dot = ((x - p.x) * view[0] + (z - p.z) * view[1]) / dist;
        if (dot > 0.35) continue;
      }
      if (this.cars.some((o2) => o2 !== c && o2.alive && Math.hypot(o2.x - x, o2.z - z) < 20)) continue;
      c.x = x; c.z = z; c.dir = dir; c.lane = lane; c.o = o; c.ni = ni; c.nj = nj;
      c.mode = 'line'; c.arc = null; c.slipping = false; c.turn = 'S';
      if (!this.plan(c)) continue;
      c.cruise = (c.truck ? 0.8 : 1) * (lane === 0 ? rand(14, 19) : lane === 1 ? rand(11, 15) : rand(9, 13));
      c.speed = c.cruise * 0.9;
      c.stall = 0; c.ghost = 0; c.nm = 0; c.alive = true;
      c.yaw = DIR_YAW[dir];
      c.group.visible = true;
      c.group.position.set(c.x, 0, c.z);
      c.group.rotation.y = c.yaw;
      return true;
    }
    return false;
  }

  reset(p: PlayerState) {
    for (const c of this.cars) {
      c.alive = false;
      c.group.visible = false;
    }
    for (const c of this.cars) this.spawn(c, p, 28, 430, null);
  }

  private startArc(c: AICar, dtn: number) {
    const kind = c.turn as 'R' | 'L';
    const g = arcGeom(c.dir, c.ni, c.nj, kind, kind === 'R' ? LANE_O[2] : LANE_O[0]);
    const startD = kind === 'R' ? W + RF : W;
    g.phi = clamp((startD - dtn) / g.r, 0, 1.5);
    c.arc = g;
    c.mode = 'arc';
    c.slipping = kind === 'R';
  }

  private finishArc(c: AICar) {
    const a = c.arc!;
    const nd = DIRV[a.newDir];
    const extra = Math.max(0, (a.phi - Math.PI / 2) * a.r);
    c.dir = a.newDir;
    c.lane = a.newLane;
    c.o = LANE_O[c.lane];
    c.ni += nd[0];
    c.nj += nd[1];
    c.x = a.ex + nd[0] * extra;
    c.z = a.ez + nd[1] * extra;
    c.mode = 'line';
    c.arc = null;
    c.slipping = false;
    c.turn = 'S';
    if (!this.plan(c)) c.alive = false;
  }

  update(dt: number, ctx: TrafficCtx) {
    const pl = ctx.player;
    const fc = ctx.focus ?? pl;
    const pCircles = carCircles(pl.x, pl.z, pl.yaw, false);
    const aliveCars = this.cars.filter((c) => c.alive);
    const circlesCache = new Map<AICar, Circ[]>();
    for (const c of aliveCars) circlesCache.set(c, carCircles(c.x, c.z, c.yaw, c.truck));

    for (const c of this.cars) {
      if (!c.alive) {
        if (this.spawn(c, fc as PlayerState, 160, 430, ctx.view) === false) c.group.visible = false;
        continue;
      }
      const dv = DIRV[c.dir];
      const myFx = -Math.sin(c.yaw), myFz = -Math.cos(c.yaw);
      let vT = c.cruise;
      let lightStop = false;
      if (c.mode === 'arc') {
        vT = Math.min(vT, 10.5);
        if (c.ghost <= 0 && c.arc && c.arc.phi > 0.15 && this.mergeBlocked(c, aliveCars)) vT = Math.min(vT, 1.5);
      }
      else if (c.turn !== 'R') {
        const dtn = this.dtn(c);
        const stopDist = dtn - STOP_D;
        if (stopDist > -1) {
          const st = ctx.light(c.dir);
          const brakeDist = (c.speed * c.speed) / (2 * 5);
          if (st === 2 || (st === 1 && stopDist > brakeDist + 2)) {
            vT = Math.min(vT, Math.sqrt(2 * 4.2 * Math.max(0, stopDist - 1)));
            lightStop = true;
          }
        }
      }

      // look ahead along the actual path (handles slip-road curves and merges)
      let leaderGap = Infinity, leaderV = 0;
      if (c.ghost <= 0) {
        const look = 9 + c.speed * 1.5;
        outer: for (let d = 4; d <= look; d += 3) {
          const [sx, sz] = this.ahead(c, d);
          const test = (circs: Circ[], vx: number, vz: number) => {
            for (const [cx, cz, r] of circs) {
              if (Math.hypot(cx - sx, cz - sz) < r + 1.0) {
                leaderGap = d;
                leaderV = Math.max(0, vx * myFx + vz * myFz);
                return true;
              }
            }
            return false;
          };
          if (test(pCircles, pl.vx, pl.vz)) break outer;
          for (const o of aliveCars) {
            if (o === c) continue;
            if (Math.hypot(o.x - sx, o.z - sz) > 8) continue;
            if (test(circlesCache.get(o)!, -Math.sin(o.yaw) * o.speed, -Math.cos(o.yaw) * o.speed)) break outer;
          }
        }
      } else c.ghost -= dt;
      if (leaderGap < Infinity) {
        const gapEff = leaderGap - (c.len / 2 + 1.8);
        vT = Math.min(vT, leaderV + Math.sqrt(2 * 8 * Math.max(0, gapEff - 1)));
      }
      if (c.speed < 0.3 && !lightStop && leaderGap < Infinity) {
        c.stall += dt;
        if (c.stall > 5) { c.ghost = 3.5; c.stall = 0; }
      } else c.stall = 0;

      if (c.speed < vT) c.speed = Math.min(vT, c.speed + 3.2 * dt);
      else c.speed = Math.max(vT, c.speed - 11 * dt);

      // move
      let latV = 0;
      if (c.mode === 'line') {
        c.x += dv[0] * c.speed * dt;
        c.z += dv[1] * c.speed * dt;
        const oT = LANE_O[c.lane];
        const prev = c.o;
        let shift = clamp(oT - c.o, -2.4 * dt, 2.4 * dt);
        if (Math.abs(shift) > 1e-6 && c.ghost <= 0 && this.laneBlocked(c, shift, aliveCars)) {
          shift = 0;
          c.speed = Math.max(0, c.speed - 2.5 * dt);
        }
        c.o += shift;
        latV = (c.o - prev) / dt;
        this.setLateral(c);
        const dtn = this.dtn(c);
        if ((c.turn === 'R' && dtn <= W + RF) || (c.turn === 'L' && dtn <= W)) {
          const nominal = c.turn === 'R' ? LANE_O[2] : LANE_O[0];
          if (Math.abs(c.o - nominal) > 1.2 && nodeOK(c.ni + dv[0], c.nj + dv[1])) {
            // not in the right lane in time -> carry straight on instead of cutting across
            c.turn = 'S';
            if (c.lane === 2) c.lane = 1;
          }
        }
        if (c.turn === 'R' && dtn <= W + RF) this.startArc(c, dtn);
        else if (c.turn === 'L' && dtn <= W) this.startArc(c, dtn);
        else if (c.turn === 'S' && dtn <= 0) {
          c.ni += dv[0];
          c.nj += dv[1];
          if (!this.plan(c)) c.alive = false;
        }
        c.yaw = DIR_YAW[c.dir] - Math.atan2(latV, Math.max(c.speed, 2));
      }
      if (c.mode === 'arc' && c.arc) {
        const a = c.arc;
        a.phi += (c.speed * dt) / a.r;
        if (a.phi >= Math.PI / 2) this.finishArc(c);
        else {
          const [x, z] = arcPos(a, a.phi);
          c.x = x; c.z = z;
          const hx = a.fx * Math.cos(a.phi) + a.sx * Math.sin(a.phi);
          const hz = a.fz * Math.cos(a.phi) + a.sz * Math.sin(a.phi);
          c.yaw = Math.atan2(-hx, -hz);
        }
      }

      // far away -> recycle near the player again
      if (Math.hypot(c.x - fc.x, c.z - fc.z) > 540) c.alive = false;

      c.nm -= dt;
      c.group.position.set(c.x, 0, c.z);
      c.group.rotation.y = c.yaw;
      c.group.visible = c.alive;
      circlesCache.set(c, carCircles(c.x, c.z, c.yaw, c.truck));

      // player interaction
      if (c.alive) {
        const circs = circlesCache.get(c)!;
        let minGap = Infinity;
        for (const [ax, az, ar] of circs)
          for (const [bx, bz, br] of pCircles) {
            const d = Math.hypot(bx - ax, bz - az);
            const gap = d - ar - br;
            if (gap < minGap) minGap = gap;
            if (gap < 0 && ctx.collide) {
              const nx = (bx - ax) / (d || 1), nz = (bz - az) / (d || 1);
              ctx.onHit(c, nx, nz, -gap, -Math.sin(c.yaw) * c.speed, -Math.cos(c.yaw) * c.speed);
            }
          }
        if (ctx.collide && minGap > 0.05 && minGap < 1.7 && c.nm <= 0) {
          const rel = Math.hypot(pl.vx + Math.sin(c.yaw) * c.speed, pl.vz + Math.cos(c.yaw) * c.speed);
          if (rel > 9 && pl.speed > 8) { c.nm = 2.5; ctx.onNear(c); }
        }
      }
    }
  }
}

