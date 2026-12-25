import * as THREE from 'three';
import { glowTex } from './shared';
import { headMat, playerTailMat } from './cars';
import { makeCanvas, clamp, wrapAngle } from './math';
import { economy } from './economy';
import { sandAmt, inDesert, pavedDist, hwyQ, zc, zcd, pwAt, inHub, CAMP, HWY_X0, PLAZA_X } from './desertCore';
import { Bucket, M4, paint4, addWheel } from './rental4x4';

/**
 * SOFT SAND: bogging detection, the self-recovery mini-game and the 6x6 Desert Recovery tow truck.
 * The React pop-up (ui/RecoveryHud.tsx) reads `recoveryStore`.
 */
export const TOW_PRICE = 30;
export interface RecoveryView {
  /** null = nothing to show */
  stage: null | 'stuck' | 'tow';
  /** 0 choose · 1 deflating · 2 rock the wheels · 3 feather the throttle */
  step: number;
  psi: number; rocks: number; progress: number; revs: number; towText: string; onFoot: boolean; canTow: boolean; fade: number;
}
export const ROCKS_NEEDED = 6;
const EMPTY: RecoveryView = { stage: null, step: 0, psi: 35, rocks: 0, progress: 0, revs: 0, towText: '', onFoot: false, canTow: true, fade: 0 };
let view = EMPTY, viewKey = '';
const subs = new Set<() => void>();
export const recoveryStore = {
  get: () => view,
  subscribe(fn: () => void) { subs.add(fn); return () => { subs.delete(fn); }; },
  set(v: RecoveryView) {
    const k = JSON.stringify(v);
    if (k === viewKey) return;
    viewKey = k; view = v;
    subs.forEach((f) => f());
  },
};

export interface CarState { x: number; z: number; yaw: number; vx: number; vz: number; vf: number; vl: number; speed: number; throttle: number; steer: number; gx: number; gz: number; onFoot: boolean; parking: boolean }
export interface RecoveryCtx {
  car: CarState; playing: boolean; fourWD: boolean; awd: boolean; keys: Record<string, boolean>;
  groundH: (x: number, z: number) => number;
  toast: (m: string) => void; clink: () => void; coin: () => void;
}

function buildTowTruck() {
  const root = new THREE.Group();
  root.rotation.order = 'YXZ';
  const b = new Bucket();
  const sand = paint4('#e0a12b'), dark = paint4('#2b2f36');
  // cab + bonnet
  b.rbox(2.2, 0.62, 1.5, 0.12, sand, 0, 1.18, -2.75);
  b.rbox(2.3, 0.75, 2.0, 0.1, sand, 0, 1.25, -1.05);
  b.rbox(2.18, 0.9, 1.6, 0.16, sand, 0, 2.02, -0.9);
  b.box(1.95, 0.55, 0.05, M4.black, 0, 2.08, -1.72);
  for (const s of [-1, 1]) { b.box(0.05, 0.52, 1.3, M4.black, s * 1.095, 2.08, -0.9); b.box(0.04, 0.9, 0.04, sand, s * 1.11, 2.05, -0.9); }
  // nose
  b.box(1.2, 0.36, 0.06, M4.black, 0, 1.2, -3.52);
  for (let k = -1; k <= 1; k++) b.box(1.15, 0.05, 0.05, M4.chrome, 0, 1.2 + k * 0.11, -3.56);
  for (const s of [-1, 1]) { b.disc(0.14, 0.06, headMat, s * 0.82, 1.22, -3.52); b.box(0.2, 0.2, 0.06, playerTailMat, s * 0.95, 1.1, 3.5); }
  b.box(2.35, 0.26, 0.3, M4.black, 0, 0.82, -3.55);
  b.disc(0.13, 0.62, M4.gun, 0, 1.02, -3.66, 'x'); // winch drum
  b.disc(0.15, 0.3, M4.red, 0, 1.02, -3.66, 'x');
  for (const s of [-1, 1]) b.tube([s * 0.9, 0.82, -3.7], [s * 0.6, 1.55, -3.68], 0.06, M4.black);
  b.tube([-0.6, 1.55, -3.68], [0.6, 1.55, -3.68], 0.06, M4.black);
  // flatbed + A-frame crane
  b.box(2.3, 0.18, 3.5, dark, 0, 1.12, 1.72);
  for (const s of [-1, 1]) { b.box(0.1, 0.36, 3.5, sand, s * 1.14, 1.34, 1.72); b.tube([s * 0.8, 1.2, 0.5], [0, 2.9, 2.6], 0.08, M4.red); b.box(0.45, 0.06, 1.3, M4.orange, s * 1.22, 1.6, 1.1, 0, 0, s * 1.35); }
  b.tube([0, 1.2, 2.9], [0, 2.9, 2.6], 0.09, M4.red);
  b.tube([0, 2.9, 2.6], [0, 2.1, 3.7], 0.02, M4.chrome);
  b.box(0.16, 0.2, 0.16, M4.black, 0, 2.02, 3.72);
  // chassis, snorkel, light bar base
  for (const s of [-1, 1]) b.box(0.16, 0.22, 6.6, M4.matte, s * 0.6, 0.78, 0);
  b.tube([1.2, 1.3, -1.9], [1.14, 2.7, -1.6], 0.07, M4.black);
  b.box(1.6, 0.1, 0.34, M4.black, 0, 2.52, -0.9);
  for (const z of [-2.6, 1.3, 2.7]) {
    for (const s of [-1, 1]) { addWheel(b, s * 1.08, 0.56, z, 0.56, s, 0.46, M4.gold); b.box(0.55, 0.09, 1.3, M4.black, s * 1.12, 1.2, z); }
    b.tube([-1, 0.56, z], [1, 0.56, z], 0.08, M4.gun);
  }
  b.build(root);
  const c = makeCanvas(512, 128), g = c.getContext('2d')!;
  g.fillStyle = '#111'; g.fillRect(0, 0, 512, 128);
  g.fillStyle = '#ffb020'; g.font = '900 52px Orbitron, Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('DESERT RECOVERY', 256, 66, 480);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  for (const s of [-1, 1]) { const p = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 0.42), new THREE.MeshBasicMaterial({ map: tex })); p.position.set(s * 1.156, 1.3, -1.05); p.rotation.y = s * Math.PI / 2; root.add(p); }
  const beacons = [-0.6, 0.6].map((x) => {
    const mat = new THREE.MeshStandardMaterial({ color: 0x5a3200, emissive: 0xffa000, emissiveIntensity: 1 });
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.2, 0.26), mat);
    m.position.set(x, 2.66, -0.9);
    const sm = new THREE.SpriteMaterial({ map: glowTex, color: 0xffa411, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    const sp = new THREE.Sprite(sm);
    sp.position.copy(m.position); sp.scale.setScalar(3.4);
    root.add(m, sp);
    return { mat, sm };
  });
  root.visible = false;
  return { root, beacons };
}

export class Recovery {
  private state: 'idle' | 'stuck' | 'approach' | 'hook' | 'pull' | 'fade' | 'leave' = 'idle';
  private step = 0;
  private bog = 0;
  private immune = 0;
  private psi = 35;
  private rocks = 0;
  private lastRock = '';
  private progress = 0;
  private revs = 0;
  private t = 0;
  private clock = 0;
  private fade = 0;
  private rock = 0;
  private truck: ReturnType<typeof buildTowTruck>;
  private cable: THREE.Mesh;
  private tx = 0; private tz = 0; private dx = 0; private dz = 1;
  private goal = { x: 0, z: 0, yaw: 0 };
  /** visual-only offsets for the player car */
  sink = 0;
  wobble = 0;

  constructor(scene: THREE.Scene) {
    this.truck = buildTowTruck();
    this.cable = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1, 5), new THREE.MeshBasicMaterial({ color: 0x15171a }));
    this.cable.visible = false;
    scene.add(this.truck.root, this.cable);
  }

  /** the car is bogged or on the winch: physics must not move it */
  get holds() { return this.state === 'stuck' || this.state === 'approach' || this.state === 'hook' || this.state === 'pull' || this.state === 'fade'; }
  get isStuck() { return this.state === 'stuck'; }

  reset() {
    this.state = 'idle'; this.step = 0; this.bog = 0; this.immune = 6; this.sink = 0; this.wobble = 0; this.fade = 0;
    this.truck.root.visible = false; this.cable.visible = false;
    recoveryStore.set(EMPTY);
  }

  private bogDown(ctx: RecoveryCtx) {
    this.state = 'stuck'; this.step = 0; this.psi = 35; this.rocks = 0; this.lastRock = ''; this.progress = 0; this.revs = 0;
    const c = ctx.car;
    c.vx = c.vz = c.vf = c.vl = c.speed = 0;
    ctx.clink();
    ctx.toast('⚠ CAR STUCK IN SOFT SAND · [X] SELF-RECOVERY · [H] TOW TRUCK');
  }

  /** returns true when the key was used by the recovery system */
  key(code: string, ctx: RecoveryCtx): boolean {
    if (code === 'KeyV' && this.holds) { ctx.toast('STUCK IN SAND · RECOVER THE CAR FIRST'); return true; }
    if (this.state !== 'stuck') return false;
    if (code === 'KeyH') { this.callTow(ctx); return true; }
    if (ctx.car.onFoot) return false;
    if (code === 'KeyX') {
      if (this.step === 0) { this.step = 1; this.t = 0; ctx.clink(); }
      return true;
    }
    const l = code === 'KeyA' || code === 'ArrowLeft', r = code === 'KeyD' || code === 'ArrowRight';
    if (this.step === 2 && (l || r)) {
      const side = l ? 'l' : 'r';
      if (side !== this.lastRock) {
        this.lastRock = side; this.rocks++; this.rock = l ? -1 : 1; this.t = 0;
        ctx.clink();
        if (this.rocks >= ROCKS_NEEDED) { this.step = 3; this.progress = 0; this.revs = 0; }
      }
      return true;
    }
    return false;
  }

  callTow(ctx: RecoveryCtx) {
    if (this.state !== 'stuck') return;
    if (!economy.spend(TOW_PRICE, 'tow')) { ctx.clink(); ctx.toast(`NOT ENOUGH CC · TOW COSTS ${TOW_PRICE} CC · SELF-RECOVERY [X] IS FREE`); return; }
    ctx.coin();
    const c = ctx.car;
    const q = hwyQ(c.x, c.z);
    const xs = clamp(q.xs, HWY_X0 + 90, PLAZA_X - 30), side = q.lat >= 0 ? 1 : -1;
    const lat = side * (pwAt(xs) - 4.5), ds = zcd(xs), L = Math.hypot(1, ds);
    this.goal = { x: xs - (ds / L) * lat, z: zc(xs) + lat / L, yaw: side > 0 ? Math.atan2(-1 / L, -ds / L) : Math.atan2(1 / L, ds / L) };
    let dx = this.goal.x - c.x, dz = this.goal.z - c.z;
    const D = Math.hypot(dx, dz) || 1;
    dx /= D; dz /= D;
    this.dx = dx; this.dz = dz;
    const start = Math.min(75, D + 30);
    this.tx = c.x + dx * start; this.tz = c.z + dz * start;
    this.state = 'approach'; this.t = 0; this.step = 0;
    this.truck.root.visible = true;
    ctx.toast(`−${TOW_PRICE} CC · 6x6 DESERT RECOVERY IS ON THE WAY`);
  }

  private free(ctx: RecoveryCtx) {
    const c = ctx.car;
    this.state = 'idle'; this.step = 0; this.bog = 0; this.immune = 20;
    c.vf = 8; c.vx = -Math.sin(c.yaw) * 8; c.vz = -Math.cos(c.yaw) * 8; c.speed = 8;
    ctx.coin();
    ctx.toast('BROKE FREE! · 15 PSI + 4L ENGAGED · KEEP YOUR MOMENTUM');
  }

  private placeTruck(groundH: (x: number, z: number) => number) {
    const r = this.truck.root, fx = -this.dx, fz = -this.dz; // the truck always faces the stuck car
    const hf = groundH(this.tx + fx * 2.6, this.tz + fz * 2.6), hr = groundH(this.tx - fx * 2.6, this.tz - fz * 2.6);
    r.position.set(this.tx, (hf + hr) / 2, this.tz);
    r.rotation.set(Math.atan2(hf - hr, 5.2), Math.atan2(this.dx, this.dz), 0);
  }

  update(dt: number, ctx: RecoveryCtx) {
    const c = ctx.car;
    this.clock += dt;
    this.immune = Math.max(0, this.immune - dt);
    let towText = '';

    /* ---- bogging down */
    if (this.state === 'idle' || this.state === 'leave') {
      const driving = ctx.playing && !c.onFoot && !c.parking;
      const deep = driving && this.immune <= 0 && inDesert(c.x, c.z) && !inHub(c.x, c.z) && sandAmt(c.x, c.z) > 0.92 && pavedDist(c.x, c.z) > 8
        && Math.hypot(c.x - CAMP.x, c.z - CAMP.z) > 70;
      let rate = 0;
      if (deep) {
        if (c.speed < 8 / 3.6 && Math.hypot(c.gx, c.gz) > 0.17) rate = 0.9; // stopped on a steep soft slope: even a 4x4 digs in
        else if (!ctx.fourWD) rate = (c.speed > 16 ? 0.07 : c.speed > 8 ? 0.18 : 0.4) * (ctx.awd ? 0.6 : 1); // street tyres on deep sand
      }
      this.bog = rate > 0 ? this.bog + rate * dt : Math.max(0, this.bog - dt * 0.7);
      if (this.bog >= 1 && this.state === 'idle') this.bogDown(ctx);
    }

    /* ---- self-recovery mini-game */
    if (this.state === 'stuck') {
      this.t += dt;
      if (this.step === 1) {
        this.psi = 35 - 20 * clamp(this.t / 1.8, 0, 1);
        if (this.t >= 1.8) { this.step = 2; this.t = 0; ctx.toast('TYRES AT 15 PSI · 4L + DIFF-LOCK ENGAGED'); }
      }
      if (this.step === 2 && this.t > 2.5 && this.rocks > 0) { this.rocks--; this.t = 1.5; this.lastRock = ''; }
      const gas = !c.onFoot && !!(ctx.keys.KeyW || ctx.keys.ArrowUp);
      this.revs = clamp(this.revs + (gas ? 0.85 : -0.95) * dt, 0, 1);
      if (this.step === 3) {
        const green = this.revs > 0.4 && this.revs < 0.75;
        this.progress = clamp(this.progress + (green ? dt / 2.4 : this.revs > 0.85 ? -dt * 0.45 : -dt * 0.05), 0, 1);
        if (this.progress >= 1) this.free(ctx);
      }
      c.throttle = this.step === 0 && this.t < 1.6 ? 0.85 : this.revs; // wheel-spin sand plumes + engine note
    }

    /* ---- tow truck */
    const faceTruck = () => { c.throttle = 0.2; const goal = Math.atan2(-this.dx, -this.dz); c.yaw += wrapAngle(goal - c.yaw) * (1 - Math.exp(-dt * 3.5)); };
    if (this.state === 'approach') {
      const sx = c.x + this.dx * 9, sz = c.z + this.dz * 9;
      const left = Math.hypot(sx - this.tx, sz - this.tz);
      const v = Math.min(left, (4 + Math.min(left, 30) * 0.55) * dt);
      if (left > 0.3) { this.tx += ((sx - this.tx) / left) * v; this.tz += ((sz - this.tz) / left) * v; }
      else { this.state = 'hook'; this.t = 0; ctx.clink(); }
      towText = `TOW TRUCK ARRIVING · ${Math.round(left)} M`;
    } else if (this.state === 'hook') {
      this.t += dt;
      faceTruck();
      towText = 'HOOKING THE WINCH CABLE…';
      if (this.t > 1.8) { this.state = 'pull'; this.t = 0; ctx.clink(); }
    } else if (this.state === 'pull') {
      this.t += dt;
      faceTruck();
      const remain = Math.hypot(this.goal.x - c.x, this.goal.z - c.z);
      const v = Math.min(Math.min(11, 2 + this.t * 3) * dt, remain);
      c.x += this.dx * v; c.z += this.dz * v;
      this.tx = c.x + this.dx * 9; this.tz = c.z + this.dz * 9;
      towText = `WINCHING TO FIRM GROUND · ${Math.round(remain)} M`;
      if (remain < 0.5 || (this.t > 7 && remain > 30)) { this.state = 'fade'; this.t = 0; }
    } else if (this.state === 'fade') {
      const before = this.t;
      this.t += dt;
      this.fade = clamp(1 - Math.abs(this.t - 0.6) / 0.55, 0, 1);
      towText = 'BACK TO THE HIGHWAY…';
      if (before < 0.6 && this.t >= 0.6) {
        c.x = this.goal.x; c.z = this.goal.z; c.yaw = this.goal.yaw;
        this.tx = c.x + this.dx * 11; this.tz = c.z + this.dz * 11;
        this.cable.visible = false;
      }
      if (this.t > 1.2) {
        this.state = 'leave'; this.t = 0; this.fade = 0; this.immune = 12; this.bog = 0;
        ctx.coin();
        ctx.toast('RECOVERED · YOU ARE BACK ON FIRM GROUND · SAFE DRIVING');
      }
    } else if (this.state === 'leave') {
      this.t += dt;
      this.tx += this.dx * Math.min(16, this.t * 7) * dt; this.tz += this.dz * Math.min(16, this.t * 7) * dt;
      if (this.t > 5) { this.state = 'idle'; this.truck.root.visible = false; }
    }

    if (this.truck.root.visible) {
      this.placeTruck(ctx.groundH);
      this.truck.beacons.forEach((bc, i) => {
        const on = Math.sin(this.clock * 9 + i * Math.PI) > 0;
        bc.mat.emissiveIntensity = on ? 3.2 : 0.3;
        bc.sm.opacity = on ? 0.95 : 0.08;
      });
    }
    this.cable.visible = this.state === 'hook' || this.state === 'pull';
    if (this.cable.visible) {
      const a = new THREE.Vector3(this.tx - this.dx * 3.7, ctx.groundH(this.tx - this.dx * 3.7, this.tz - this.dz * 3.7) + 1.02, this.tz - this.dz * 3.7);
      const nx = c.x - Math.sin(c.yaw) * 2.4, nz = c.z - Math.cos(c.yaw) * 2.4;
      const d = new THREE.Vector3(nx, ctx.groundH(nx, nz) + 0.7, nz).sub(a);
      const len = d.length();
      this.cable.position.copy(a).addScaledVector(d, 0.5);
      this.cable.scale.set(1, len, 1);
      this.cable.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    }

    /* ---- visuals: tyres dug in, rocking */
    const sinkTo = this.state === 'stuck' ? (this.step === 3 ? 0.14 * (1 - this.progress * 0.6) : 0.14) : this.state === 'approach' || this.state === 'hook' ? 0.14 : 0;
    this.sink += (sinkTo - this.sink) * (1 - Math.exp(-dt * 5));
    this.rock *= Math.exp(-dt * 4);
    this.wobble = this.rock * 0.055 + (this.state === 'stuck' ? Math.sin(this.clock * 38) * 0.008 * this.revs : 0);

    recoveryStore.set(this.state === 'stuck' ? {
      stage: 'stuck', step: this.step, psi: Math.round(this.psi), rocks: this.rocks, progress: Math.round(this.progress * 50) / 50,
      revs: Math.round(this.revs * 40) / 40, towText: '', onFoot: c.onFoot, canTow: economy.canAfford(TOW_PRICE), fade: 0,
    } : towText ? { ...EMPTY, stage: 'tow', towText, fade: Math.round(this.fade * 20) / 20 } : EMPTY);
  }
}
