import * as THREE from 'three';

/**
 * Drift effects for the player car.
 *  - SkidMarks: a ring-buffer pool of dark, semi-transparent quads (one draw call) laid on the asphalt at y = 0.015.
 *    Every quad fades with age; when the pool wraps, the oldest mark is simply recycled.
 *  - TireSmoke: pooled, soft billboard puffs (one instanced draw call) that rise, expand and fade from the rear tyres.
 */

export const SKID_Y = 0.015;

/* ------------------------------------------------------------------ skid marks */
interface Trail { ok: boolean; y: number; x: number; z: number; lx: number; lz: number; rx: number; rz: number; a: number; acc: number }

export class SkidMarks {
  readonly mesh: THREE.Mesh;
  private readonly N: number;
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly baseA: Float32Array;
  private readonly birth: Float32Array;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly colAttr: THREE.BufferAttribute;
  private head = 0;
  private live = 0;
  private clock = 0;
  private readonly trails: Trail[] = [];
  /** seconds a mark stays on the road (the last 40 % is a smooth fade-out) */
  private readonly LIFE = 14;
  private readonly WIDTH = 0.25;
  private readonly STEP = 0.9; // metres of travel per quad

  constructor(scene: THREE.Scene, n = 300) {
    this.N = n;
    this.pos = new Float32Array(n * 4 * 3);
    this.col = new Float32Array(n * 4 * 4);
    this.baseA = new Float32Array(n * 4);
    this.birth = new Float32Array(n).fill(-1e9);
    for (let i = 0; i < n * 4; i++) { this.col[i * 4] = 0.0; this.col[i * 4 + 1] = 0.0; this.col[i * 4 + 2] = 0.0; this.col[i * 4 + 3] = 0; }
    const idx = new Uint16Array(n * 6);
    for (let i = 0; i < n; i++) idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 1, i * 4 + 3, i * 4 + 2], i * 6);
    const g = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.colAttr = new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.posAttr);
    g.setAttribute('color', this.colAttr);
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    scene.add(this.mesh);
    for (let i = 0; i < 2; i++) this.trails.push({ ok: false, y: 0, x: 0, z: 0, lx: 0, lz: 0, rx: 0, rz: 0, a: 0, acc: 0 });
  }

  /** call every frame the wheel is skidding; quads are only emitted every STEP metres */
  trail(wheel: number, x: number, z: number, intensity: number, y = SKID_Y) {
    const t = this.trails[wheel];
    const a = 0.6 + 0.35 * Math.min(1, Math.max(0, intensity));
    if (!t.ok) { t.ok = true; t.x = x; t.z = z; t.y = y; t.a = 0; t.acc = 0; t.lx = t.rx = NaN; return; }
    const dx = x - t.x, dz = z - t.z, d = Math.hypot(dx, dz);
    if (d > 6) { t.x = x; t.z = z; t.y = y; t.lx = NaN; t.a = 0; return; } // teleported / reset
    if (d < this.STEP) return;
    const nx = -dz / d * this.WIDTH * 0.5, nz = dx / d * this.WIDTH * 0.5; // perpendicular half-width
    // the quad starts exactly where the previous one ended, so the trail is seamless through corners
    const hasPrev = !Number.isNaN(t.lx);
    const l0x = hasPrev ? t.lx : t.x + nx, l0z = hasPrev ? t.lz : t.z + nz;
    const r0x = hasPrev ? t.rx : t.x - nx, r0z = hasPrev ? t.rz : t.z - nz;
    const l1x = x + nx, l1z = z + nz, r1x = x - nx, r1z = z - nz;
    const s = this.head;
    this.head = (this.head + 1) % this.N;
    this.live = Math.min(this.N, this.live + 1);
    const o = s * 12;
    const p = this.pos;
    const y0 = t.y; // per-vertex height: the decal follows the highway grade (roadY + 0.02)
    p[o] = l0x; p[o + 1] = y0; p[o + 2] = l0z;
    p[o + 3] = r0x; p[o + 4] = y0; p[o + 5] = r0z;
    p[o + 6] = l1x; p[o + 7] = y; p[o + 8] = l1z;
    p[o + 9] = r1x; p[o + 10] = y; p[o + 11] = r1z;
    this.baseA[s * 4] = this.baseA[s * 4 + 1] = t.a; // soft fade-in at the start of a trail
    this.baseA[s * 4 + 2] = this.baseA[s * 4 + 3] = a;
    this.birth[s] = this.clock;
    t.lx = l1x; t.lz = l1z; t.rx = r1x; t.rz = r1z; t.x = x; t.z = z; t.y = y; t.a = a;
    this.posAttr.needsUpdate = true;
    this.paint(s);
  }

  /** the wheel stopped skidding: the next skid starts a new trail */
  release(wheel: number) { this.trails[wheel].ok = false; }

  private paint(s: number) {
    const k = 1 - Math.min(1, Math.max(0, (this.clock - this.birth[s] - this.LIFE * 0.6) / (this.LIFE * 0.4)));
    const age = this.clock - this.birth[s];
    const f = age > this.LIFE ? 0 : k;
    for (let v = 0; v < 4; v++) this.col[(s * 4 + v) * 4 + 3] = this.baseA[s * 4 + v] * f;
  }

  update(dt: number) {
    this.clock += dt;
    if (!this.live) return;
    for (let s = 0; s < this.live; s++) this.paint(s);
    this.colAttr.needsUpdate = true;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/* ------------------------------------------------------------------ tyre smoke */
export class TireSmoke {
  readonly mesh: THREE.Mesh;
  private readonly N: number;
  private readonly px: Float32Array; private readonly py: Float32Array; private readonly pz: Float32Array;
  private readonly vx: Float32Array; private readonly vy: Float32Array; private readonly vz: Float32Array;
  private readonly age: Float32Array; private readonly life: Float32Array;
  private readonly s0: Float32Array; private readonly s1: Float32Array; private readonly a0: Float32Array;
  private readonly rot: Float32Array; private readonly rotV: Float32Array;
  private readonly iPos: THREE.InstancedBufferAttribute;
  private readonly iData: THREE.InstancedBufferAttribute;
  private readonly iEx: THREE.InstancedBufferAttribute;
  private readonly gy: Float32Array;
  private readonly tint: THREE.Color;
  private head = 0;
  private readonly acc = [0, 0, 0, 0];

  private readonly dust: boolean;
  private readonly spray: boolean;

  /** `dust`: soft brown earth puffs (off-road) instead of grey tyre smoke · `spray`: bright white water spray kicked up in river crossings */
  constructor(scene: THREE.Scene, n = 160, dust = false, spray = false) {
    this.N = n;
    this.dust = dust;
    this.spray = spray;
    const f = () => new Float32Array(n);
    this.px = f(); this.py = f(); this.pz = f(); this.vx = f(); this.vy = f(); this.vz = f();
    this.gy = f();
    this.age = f().fill(1); this.life = f().fill(1); this.s0 = f(); this.s1 = f(); this.a0 = f(); this.rot = f(); this.rotV = f();
    const quad = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.getAttribute('position'));
    g.setAttribute('uv', quad.getAttribute('uv'));
    this.iPos = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.iData = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.iEx = new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 2).setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < n; i++) this.iData.setW(i, Math.random());
    g.setAttribute('iEx', this.iEx);
    g.setAttribute('iPos', this.iPos);
    g.setAttribute('iData', this.iData);
    g.instanceCount = n;
    this.tint = spray ? new THREE.Color(0.85, 0.92, 0.98) : dust ? new THREE.Color(0.52, 0.4, 0.28) : new THREE.Color(0.7, 0.7, 0.72);
    // volumetric-style soft particle: domain-warped, 3-layer billow noise gives a ragged cloudy silhouette that churns as it ages;
    // alpha fades smoothly where the sprite meets the ground plane and where it gets close to the camera (no hard intersection edges)
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false,
      uniforms: { uTint: { value: this.tint } },
      vertexShader: `
        attribute vec3 iPos; attribute vec4 iData; attribute vec2 iEx;
        varying vec2 vUv; varying float vA; varying float vSeed; varying float vU; varying float vWY; varying float vG; varying float vDepth;
        void main(){
          vUv = uv; vA = iData.y; vSeed = iData.w; vU = iEx.x; vG = iEx.y;
          float c = cos(iData.z), s = sin(iData.z);
          vec2 p = vec2(position.x * c - position.y * s, position.x * s + position.y * c) * iData.x;
          vec4 mv = viewMatrix * vec4(iPos, 1.0);
          vWY = iPos.y + dot(vec3(p, 0.0), viewMatrix[1].xyz); // world height of this corner
          vDepth = -mv.z;
          mv.xy += p;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform vec3 uTint;
        varying vec2 vUv; varying float vA; varying float vSeed; varying float vU; varying float vWY; varying float vG; varying float vDepth;
        float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h(i), h(i + vec2(1.0, 0.0)), f.x), mix(h(i + vec2(0.0, 1.0)), h(i + vec2(1.0, 1.0)), f.x), f.y); }
        float billow(vec2 p, float seed){
          vec2 q = p + seed * 13.0;
          vec2 w = vec2(n(q * 1.3), n(q * 1.3 + 7.7)) - 0.5;
          float a = n(q * 1.9 + w * 1.6) * 0.55;
          a += n(q * 3.9 - w * 2.2 + 3.1) * 0.30;
          a += n(q * 8.3 + w * 3.0 + 11.0) * 0.15;
          return a;
        }
        void main(){
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          float cl = billow(p, vSeed + vU * 0.4);
          float shape = 1.0 - smoothstep(0.32, 1.0, r + (cl - 0.5) * 0.75); // ragged, billowy outline
          float dens = shape * (0.5 + 0.95 * cl);
          float ground = smoothstep(-0.06, 0.32, vWY - vG);                  // soft contact with the road / terrain
          float near = smoothstep(0.6, 3.2, vDepth);                          // soft near-camera fade (cockpit / chase cam)
          float a = dens * dens * vA * ground * near;
          if (a < 0.004) discard;
          float lit = (0.7 + 0.3 * (p.y * 0.5 + 0.5)) * (0.84 + 0.3 * cl) * mix(0.82, 1.0, shape); // sun-lit tops, shaded undersides
          gl_FragColor = vec4(uTint * lit, a);
        }`,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
    scene.add(this.mesh);
    for (let i = 0; i < n; i++) this.iData.setXYZ(i, 0, 0, 0);
  }

  /** 0 (night) .. 1 (bright day): keeps the smoke from glowing white in the dark */
  setLight(day: number) { const v = 0.2 + 0.58 * day; if (this.spray) this.tint.setRGB(v * 1.18, v * 1.26, v * 1.34); else if (this.dust) this.tint.setRGB(v * 0.92, v * 0.72, v * 0.5); else this.tint.setRGB(v, v, v * 1.03); }

  /** emit puffs from one rear tyre; `rate` in particles / second */
  emit(wheel: number, dt: number, x: number, z: number, carVx: number, carVz: number, strength: number, y = 0, boost = 1) {
    this.acc[wheel] += dt * (this.spray ? 16 + 70 * strength : this.dust ? 7 + 30 * strength : (14 + 46 * strength) * boost);
    while (this.acc[wheel] >= 1) {
      this.acc[wheel] -= 1;
      const i = this.head;
      this.head = (this.head + 1) % this.N;
      const r = Math.random;
      if (this.spray) { // water: a fast fountain of small bright droplets thrown up and out of the wheel arch
        this.px[i] = x + (r() - 0.5) * 0.5; this.py[i] = y + 0.08; this.pz[i] = z + (r() - 0.5) * 0.5; this.gy[i] = y - 0.05;
        const a = r() * 6.283, sp = 0.6 + r() * 1.9;
        this.vx[i] = carVx * 0.3 + Math.cos(a) * sp; this.vz[i] = carVz * 0.3 + Math.sin(a) * sp;
        this.vy[i] = 1.8 + r() * 2.9 * (0.5 + strength);
        this.age[i] = 0; this.life[i] = 0.5 + r() * 0.7;
        this.s0[i] = 0.3 + r() * 0.3; this.s1[i] = 0.9 + r() * 0.9 + strength * 0.8;
        this.a0[i] = 0.3 + 0.34 * strength;
        this.rot[i] = r() * 6.283; this.rotV[i] = (r() - 0.5) * 1.5;
        continue;
      }
      const halo = i % 3 === 0; // layering: every third sprite is a big, faint, long-lived halo around the dense core puffs
      this.px[i] = x + (r() - 0.5) * 0.3; this.py[i] = y + 0.12 + r() * 0.12; this.pz[i] = z + (r() - 0.5) * 0.3; this.gy[i] = y;
      this.vx[i] = carVx * 0.22 + (r() - 0.5) * (halo ? 1.8 : 1.1); this.vz[i] = carVz * 0.22 + (r() - 0.5) * (halo ? 1.8 : 1.1);
      this.vy[i] = (halo ? 0.4 : 0.55) + r() * 0.95;
      this.age[i] = 0; this.life[i] = (halo ? 1.5 : 1.0) + r() * 1.1;
      this.s0[i] = (halo ? 1.1 : 0.6) + r() * 0.5;
      this.s1[i] = ((this.dust ? 3.0 : 2.2) + r() * 1.4 + strength * 1.2) * (halo ? 1.5 : 1.0) * (0.8 + 0.3 * boost); // dynamic expansion
      this.a0[i] = (this.dust ? 0.12 + 0.24 * strength : (0.18 + 0.3 * strength) * Math.min(1.35, 0.85 + 0.3 * boost)) * (halo ? 0.55 : 1.0);
      this.rot[i] = r() * 6.283; this.rotV[i] = (r() - 0.5) * 0.9;
    }
  }

  update(dt: number) {
    const drag = Math.exp(-dt * 1.4);
    for (let i = 0; i < this.N; i++) {
      if (this.age[i] >= this.life[i]) { if (this.iData.getY(i) !== 0) this.iData.setY(i, 0); continue; }
      this.age[i] += dt;
      const u = Math.min(1, this.age[i] / this.life[i]);
      this.vx[i] *= drag; this.vz[i] *= drag; this.vy[i] *= Math.exp(-dt * 0.9);
      if (this.spray) this.vy[i] -= 7.5 * dt; // droplets fall back to the stream
      this.px[i] += this.vx[i] * dt; this.py[i] += this.vy[i] * dt; this.pz[i] += this.vz[i] * dt;
      this.rot[i] += this.rotV[i] * dt;
      const grow = 1 - (1 - u) * (1 - u); // quick puff, slow spread
      const fade = Math.min(1, u * 9) * (1 - u) * (1 - u * 0.2);
      this.iPos.setXYZ(i, this.px[i], this.py[i], this.pz[i]);
      this.iData.setXYZ(i, this.s0[i] + (this.s1[i] - this.s0[i]) * grow, this.a0[i] * fade, this.rot[i]);
      this.iEx.setXY(i, u, this.gy[i]);
    }
    this.iPos.needsUpdate = true;
    this.iData.needsUpdate = true;
    this.iEx.needsUpdate = true;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
