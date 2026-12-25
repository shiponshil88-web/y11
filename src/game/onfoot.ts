import * as THREE from 'three';
import { clamp, lerp, wrapAngle } from './math';
import { buildHuman, poseHuman, PLAYER_LOOK, type Human } from './people';
import type { Obstacle } from './city';
import type { CarLike } from './pedestrians';

/** Controllable 3D player character: camera-relative walking / sprinting / jumping with real ground-height detection. */

export const WALK_SPEED = 3.1;
export const SPRINT_SPEED = 7.4;
const GRAVITY = 18;
const JUMP_V = 6.4;
const RADIUS = 0.36;

export interface WalkInput { f: boolean; b: boolean; l: boolean; r: boolean; sprint: boolean; jump: boolean }
export interface WalkEnv {
  groundH: (x: number, z: number) => number;
  obstacles: Obstacle[];
  /** the player's own car (solid box) */
  car: { x: number; z: number; yaw: number; gy: number };
  cars: readonly CarLike[];
  /** roof height above a point (underground only): keeps the camera inside the cave */
  ceilH?: (x: number, z: number) => number;
  /** walkable villa interiors: level-aware floor height, wall lists for the ground / upper storey and the ceiling above a point */
  villa?: {
    floorH: (x: number, z: number, y: number) => number | null;
    ground: Obstacle[]; upper: Obstacle[];
    ceilH: (x: number, z: number, y: number) => number;
  };
}

export class Walker {
  human: Human;
  x = 0; z = 0; y = 0; vx = 0; vz = 0; vy = 0;
  yaw = 0; // body heading (model faces -z at yaw 0, same as the cars)
  camYaw = 0; pitch = 0.32;
  fpv = false;
  grounded = true;
  speed = 0;
  active = false;
  private landKick = 0;
  private time = 0;
  private dist = 3.7;
  private bob = 0;

  constructor(scene: THREE.Scene) {
    this.human = buildHuman(PLAYER_LOOK);
    this.human.root.visible = false;
    scene.add(this.human.root);
  }

  spawn(x: number, z: number, yaw: number, gh: number) {
    this.x = x; this.z = z; this.y = gh; this.vx = this.vz = this.vy = 0;
    this.yaw = yaw; this.camYaw = yaw; this.pitch = 0.3; this.grounded = true; this.speed = 0; this.landKick = 0;
    this.active = true;
    this.human.root.visible = !this.fpv;
    this.human.root.position.set(x, gh, z);
    this.human.root.rotation.y = yaw;
  }
  despawn() {
    this.active = false;
    this.human.root.visible = false;
  }

  /** mouse-drag / Q-E orbit */
  look(dyaw: number, dpitch: number) {
    this.camYaw = wrapAngle(this.camYaw + dyaw);
    this.pitch = clamp(this.pitch + dpitch, this.fpv ? -1.3 : -0.28, this.fpv ? 1.3 : 1.2);
  }
  toggleView() {
    this.fpv = !this.fpv;
    this.pitch = this.fpv ? 0 : 0.3;
    this.human.root.visible = this.active && !this.fpv;
  }

  /** feet probe: highest of the centre and four points on a small ring, so kerb bevels never clip through the boots */
  private ground(env: WalkEnv, x: number, z: number) {
    const vf = env.villa?.floorH(x, z, this.y);
    if (vf !== null && vf !== undefined) return vf;
    let h = env.groundH(x, z);
    const r = 0.22;
    h = Math.max(h, env.groundH(x + r, z), env.groundH(x - r, z), env.groundH(x, z + r), env.groundH(x, z - r));
    return h;
  }

  update(dt: number, inp: WalkInput, env: WalkEnv) {
    this.time += dt;
    // ---- camera-relative wish direction
    const sn = Math.sin(this.camYaw), cs = Math.cos(this.camYaw);
    const fwd = (inp.f ? 1 : 0) - (inp.b ? 1 : 0), strafe = (inp.r ? 1 : 0) - (inp.l ? 1 : 0);
    let wx = -sn * fwd + cs * strafe, wz = -cs * fwd - sn * strafe;
    const wl = Math.hypot(wx, wz);
    if (wl > 0) { wx /= wl; wz /= wl; }
    const sprint = inp.sprint && wl > 0 && (this.grounded || this.speed > WALK_SPEED);
    const target = wl > 0 ? (sprint ? SPRINT_SPEED : WALK_SPEED) : 0;
    const k = 1 - Math.exp(-dt * (this.grounded ? (wl > 0 ? 9 : 12) : 2.2));
    this.vx += (wx * target - this.vx) * k;
    this.vz += (wz * target - this.vz) * k;

    // ---- jump + gravity
    if (inp.jump && this.grounded) { this.vy = JUMP_V; this.grounded = false; }
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    const gh = this.ground(env, this.x, this.z);
    if (this.grounded) {
      if (this.y - gh > 0.35) this.grounded = false; // walked off a ledge
      else this.y += (gh - this.y) * (1 - Math.exp(-dt * 40)); // step up / down kerbs smoothly
    }
    if (!this.grounded) {
      this.vy -= GRAVITY * dt;
      this.y += this.vy * dt;
      if (this.y <= gh && this.vy <= 0) {
        if (this.vy < -3) this.landKick = clamp(-this.vy / 9, 0.2, 1);
        this.y = gh; this.vy = 0; this.grounded = true;
      }
    }
    this.landKick = Math.max(0, this.landKick - dt * 4);

    // ---- solids: buildings / world edge, the parked car, other cars
    this.collide(env);
    this.speed = Math.hypot(this.vx, this.vz);

    // ---- facing: follow the movement (3rd person) or the camera (1st person)
    if (this.fpv) this.yaw += wrapAngle(this.camYaw - this.yaw) * (1 - Math.exp(-dt * 14));
    else if (this.speed > 0.4 && wl > 0) this.yaw += wrapAngle(Math.atan2(-this.vx, -this.vz) - this.yaw) * (1 - Math.exp(-dt * 12));

    const root = this.human.root;
    root.position.set(this.x, this.y, this.z);
    root.rotation.y = this.yaw;
    poseHuman(this.human, dt, this.grounded ? this.speed : Math.min(this.speed, 4), !this.grounded, this.vy, this.time, this.landKick);
    if (this.grounded && this.speed > 0.5) this.bob += dt * this.speed * 1.45; else this.bob *= 0.9;
  }

  private collide(env: WalkEnv) {
    for (let pass = 0; pass < 3; pass++) {
      const vl = env.villa ? (this.y > 2.6 ? env.villa.upper : env.villa.ground) : null;
      for (let oi = 0, on = env.obstacles.length + (vl ? vl.length : 0); oi < on; oi++) {
        const ob = oi < env.obstacles.length ? env.obstacles[oi] : vl![oi - env.obstacles.length];
        if (ob.noWalk) continue;
        if (this.x < ob.minx - 3 || this.x > ob.maxx + 3 || this.z < ob.minz - 3 || this.z > ob.maxz + 3) continue;
        const sd = ob.sd(this.x, this.z);
        if (sd >= RADIUS) continue;
        const e = 0.05;
        let nx = ob.sd(this.x + e, this.z) - ob.sd(this.x - e, this.z), nz = ob.sd(this.x, this.z + e) - ob.sd(this.x, this.z - e);
        const l = Math.hypot(nx, nz);
        if (l < 1e-6) continue;
        nx /= l; nz /= l;
        this.x += nx * (RADIUS - sd); this.z += nz * (RADIUS - sd);
        const vn = this.vx * nx + this.vz * nz;
        if (vn < 0) { this.vx -= vn * nx; this.vz -= vn * nz; }
      }
      // own car: oriented box
      const c = env.car;
      if (this.y < c.gy + 1.45) {
        const sn = Math.sin(c.yaw), cs = Math.cos(c.yaw);
        const dx = this.x - c.x, dz = this.z - c.z;
        const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
        const hx = 0.97 + RADIUS, hz = 2.2 + RADIUS;
        if (Math.abs(lx) < hx && Math.abs(lz) < hz) {
          const px = hx - Math.abs(lx), pz = hz - Math.abs(lz);
          let nlx = 0, nlz = 0;
          if (px < pz) nlx = Math.sign(lx || 1) * px; else nlz = Math.sign(lz || 1) * pz;
          this.x += nlx * cs + nlz * sn; this.z += -nlx * sn + nlz * cs;
          const nl = Math.hypot(nlx, nlz) || 1, nnx = (nlx * cs + nlz * sn) / nl, nnz = (-nlx * sn + nlz * cs) / nl;
          const vn = this.vx * nnx + this.vz * nnz;
          if (vn < 0) { this.vx -= vn * nnx; this.vz -= vn * nnz; }
        }
      }
      for (const a of env.cars) {
        if (a.alive === false) continue;
        if (Math.abs(a.x - this.x) > 7 || Math.abs(a.z - this.z) > 7) continue;
        const fx = -Math.sin(a.yaw), fz = -Math.cos(a.yaw);
        for (const lz of a.truck ? [-2.5, 0.5, 3.1] : [-1.35, 1.35]) {
          const bx = a.x - fx * lz, bz = a.z - fz * lz, r = (a.truck ? 1.4 : 1.05) + RADIUS;
          const ox = this.x - bx, oz = this.z - bz, d = Math.hypot(ox, oz);
          if (d < r && d > 1e-4) { this.x += (ox / d) * (r - d); this.z += (oz / d) * (r - d); }
        }
      }
    }
  }

  /** place the (perspective) camera; returns the field of view */
  placeCamera(camera: THREE.PerspectiveCamera, dt: number, env: WalkEnv): number {
    const sprintF = clamp((this.speed - WALK_SPEED) / (SPRINT_SPEED - WALK_SPEED), 0, 1);
    const sn = Math.sin(this.camYaw), cs = Math.cos(this.camYaw);
    const h = this.human.look.height;
    if (this.fpv) {
      const bobY = Math.sin(this.bob * 2) * 0.035 * clamp(this.speed / 4, 0, 1.4);
      const bobX = Math.cos(this.bob) * 0.02 * clamp(this.speed / 4, 0, 1.4);
      camera.position.set(this.x - sn * 0.14 + cs * bobX, this.y + 1.64 * h + bobY - this.landKick * 0.1, this.z - cs * 0.14 - sn * bobX);
      camera.rotation.set(-this.pitch, this.camYaw, 0, 'YXZ');
      return 76 + sprintF * 9;
    }
    // over-the-shoulder orbit: pivot a little to the right of the head
    const px = this.x + cs * 0.55, pz = this.z - sn * 0.55, py = this.y + 1.5 * h;
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const want = 3.7 + sprintF * 0.6;
    this.dist = lerp(this.dist, want, 1 - Math.exp(-dt * 4));
    const vl = env.villa ? (this.y > 2.6 ? env.villa.upper : env.villa.ground) : null;
    const blocked = (x: number, z: number) => {
      for (const list of vl ? [env.obstacles, vl] : [env.obstacles]) {
        for (const ob of list) {
          if (ob.noWalk) continue;
          if (x < ob.minx - 3 || x > ob.maxx + 3 || z < ob.minz - 3 || z > ob.maxz + 3) continue;
          if (ob.sd(x, z) < 0.55) return true;
        }
      }
      return false;
    };
    let d = this.dist;
    for (let i = 0; i < 12 && blocked(px + sn * cp * d, pz + cs * cp * d); i++) d *= 0.82; // pull in when a wall is behind us
    d = Math.max(d, 0.9);
    const cx = px + sn * cp * d, cz = pz + cs * cp * d;
    let cy = Math.max(py + sp * d, env.groundH(cx, cz) + 0.35);
    if (env.ceilH) cy = Math.min(cy, Math.max(env.ceilH(cx, cz) - 0.3, env.groundH(cx, cz) + 0.35));
    if (env.villa) { const vc = env.villa.ceilH(cx, cz, this.y); if (vc < 1e8) cy = Math.min(cy, Math.max(vc - 0.25, this.y + 0.5)); }
    camera.position.set(cx, cy, cz);
    camera.lookAt(px, py - 0.12, pz); // the pivot sits right of the head, so the hero frames on the left third of the screen
    return 62 + sprintF * 10;
  }
}
