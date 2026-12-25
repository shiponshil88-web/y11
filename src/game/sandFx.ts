import * as THREE from 'three';

/**
 * Flying sand: thick billowy golden-orange PLUMES (soft domain-warped billow sprites) + hard little GRAINS that arc off the wheels as rooster-tails.
 * One pooled InstancedBufferGeometry per layer (one draw call each), emitted from all four wheels, scaled by wheel slip / throttle / speed.
 */
export class SandFx {
  readonly mesh: THREE.Mesh;
  private readonly N: number;
  private readonly px: Float32Array; private readonly py: Float32Array; private readonly pz: Float32Array;
  private readonly vx: Float32Array; private readonly vy: Float32Array; private readonly vz: Float32Array;
  private readonly age: Float32Array; private readonly life: Float32Array;
  private readonly s0: Float32Array; private readonly s1: Float32Array; private readonly a0: Float32Array;
  private readonly rot: Float32Array; private readonly rotV: Float32Array; private readonly gy: Float32Array;
  private readonly iPos: THREE.InstancedBufferAttribute; private readonly iData: THREE.InstancedBufferAttribute; private readonly iEx: THREE.InstancedBufferAttribute;
  private readonly tint: THREE.Color;
  private head = 0;
  private readonly acc = [0, 0, 0, 0];
  private readonly grain: boolean;
  live = 0;

  constructor(scene: THREE.Scene, n: number, grain = false) {
    this.N = n; this.grain = grain;
    const f = () => new Float32Array(n);
    this.px = f(); this.py = f(); this.pz = f(); this.vx = f(); this.vy = f(); this.vz = f(); this.gy = f();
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
    g.setAttribute('iPos', this.iPos); g.setAttribute('iData', this.iData); g.setAttribute('iEx', this.iEx);
    g.instanceCount = n;
    this.tint = grain ? new THREE.Color(0.95, 0.66, 0.34) : new THREE.Color(0.9, 0.6, 0.32);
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
          vWY = iPos.y + dot(vec3(p, 0.0), viewMatrix[1].xyz);
          vDepth = -mv.z;
          mv.xy += p;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: grain ? `
        uniform vec3 uTint;
        varying vec2 vUv; varying float vA; varying float vSeed; varying float vU; varying float vWY; varying float vG; varying float vDepth;
        void main(){
          float r = length(vUv * 2.0 - 1.0);
          float a = (1.0 - smoothstep(0.55, 1.0, r)) * vA * smoothstep(-0.05, 0.2, vWY - vG);
          if (a < 0.02) discard;
          gl_FragColor = vec4(uTint * (1.0 + 0.5 * vSeed), a);
        }` : `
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
          float cl = billow(p, vSeed + vU * 0.5);
          float shape = 1.0 - smoothstep(0.3, 1.0, r + (cl - 0.5) * 0.8);
          float dens = shape * (0.45 + 0.95 * cl);
          float ground = smoothstep(-0.1, 0.5, vWY - vG);
          float near = smoothstep(0.6, 3.2, vDepth);
          float a = dens * dens * vA * ground * near;
          if (a < 0.004) discard;
          float lit = (0.72 + 0.28 * (p.y * 0.5 + 0.5)) * (0.86 + 0.3 * cl);
          gl_FragColor = vec4(uTint * lit, a);
        }`,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = grain ? 8 : 7;
    scene.add(this.mesh);
    for (let i = 0; i < n; i++) this.iData.setXYZ(i, 0, 0, 0);
  }

  /** 0 (night) .. 1 (bright day) */
  setLight(day: number) { const v = 0.2 + 0.8 * day; if (this.grain) this.tint.setRGB(0.95 * v, 0.66 * v, 0.34 * v); else this.tint.setRGB(0.9 * v, 0.6 * v, 0.32 * v); }

  /**
   * emit from one wheel. (fx, fz) = car forward unit vector, (rx, rz) = car right unit vector, vl = sideways speed, s = 0..1 strength.
   * Sand leaves the tyre up and BACKWARDS (rooster-tail), thrown sideways opposite to a slide.
   */
  emit(w: number, dt: number, x: number, z: number, gy: number, cvx: number, cvz: number, fx: number, fz: number, rx: number, rz: number, vl: number, s: number, rear: boolean) {
    const k = rear ? 1 : 0.55;
    this.acc[w] += dt * k * (this.grain ? 14 + 150 * s : 5 + 62 * s);
    const r = Math.random;
    while (this.acc[w] >= 1) {
      this.acc[w] -= 1;
      const i = this.head; this.head = (this.head + 1) % this.N;
      const back = 1.2 + (rear ? 5.5 : 2.6) * s * (0.4 + r() * 0.8);
      const side = (r() - 0.5) * (1.8 + 2.4 * s) - Math.sign(vl) * Math.min(Math.abs(vl), 12) * 0.3 * r();
      if (this.grain) {
        const up = 2.2 + r() * (3 + 7 * s);
        this.px[i] = x + (r() - 0.5) * 0.35; this.py[i] = gy + 0.12; this.pz[i] = z + (r() - 0.5) * 0.35; this.gy[i] = gy - 0.1;
        this.vx[i] = cvx * 0.5 - fx * back * 1.5 + rx * side * 1.4; this.vz[i] = cvz * 0.5 - fz * back * 1.5 + rz * side * 1.4; this.vy[i] = up;
        this.age[i] = 0; this.life[i] = 0.45 + r() * 0.7;
        this.s0[i] = 0.07 + r() * 0.08; this.s1[i] = this.s0[i] * 0.8; this.a0[i] = 0.85;
        this.rot[i] = 0; this.rotV[i] = 0;
        continue;
      }
      const halo = i % 3 === 0;
      this.px[i] = x + (r() - 0.5) * 0.5; this.py[i] = gy + 0.15 + r() * 0.2; this.pz[i] = z + (r() - 0.5) * 0.5; this.gy[i] = gy;
      this.vx[i] = cvx * 0.5 - fx * back + rx * side; this.vz[i] = cvz * 0.5 - fz * back + rz * side;
      this.vy[i] = (halo ? 0.9 : 1.6) + r() * (2.2 + 4.8 * s);
      this.age[i] = 0; this.life[i] = (halo ? 1.9 : 1.2) + r() * 1.1;
      this.s0[i] = (halo ? 1.0 : 0.6) + r() * 0.5;
      this.s1[i] = (2.4 + r() * 1.6 + s * 2.4) * (halo ? 1.45 : 1);
      this.a0[i] = (0.22 + 0.34 * s) * (halo ? 0.6 : 1);
      this.rot[i] = r() * 6.283; this.rotV[i] = (r() - 0.5) * 1.0;
    }
  }

  update(dt: number) {
    const drag = Math.exp(-dt * (this.grain ? 0.5 : 1.15)), vyDrag = Math.exp(-dt * (this.grain ? 0 : 0.7)), G = this.grain ? 9.8 : 5.2;
    let live = 0;
    for (let i = 0; i < this.N; i++) {
      if (this.age[i] >= this.life[i]) { if (this.iData.getY(i) !== 0) this.iData.setY(i, 0); continue; }
      live++;
      this.age[i] += dt;
      const u = Math.min(1, this.age[i] / this.life[i]);
      this.vx[i] *= drag; this.vz[i] *= drag; this.vy[i] = this.vy[i] * vyDrag - G * dt;
      this.px[i] += this.vx[i] * dt; this.py[i] += this.vy[i] * dt; this.pz[i] += this.vz[i] * dt;
      if (this.py[i] < this.gy[i] + 0.05) { this.py[i] = this.gy[i] + 0.05; this.vy[i] = Math.abs(this.vy[i]) * 0.12; this.vx[i] *= 0.7; this.vz[i] *= 0.7; }
      this.rot[i] += this.rotV[i] * dt;
      const grow = 1 - (1 - u) * (1 - u);
      const fade = this.grain ? 1 - u * u : Math.min(1, u * 8) * (1 - u) * (1 - u * 0.2);
      this.iPos.setXYZ(i, this.px[i], this.py[i], this.pz[i]);
      this.iData.setXYZ(i, this.s0[i] + (this.s1[i] - this.s0[i]) * grow, this.a0[i] * fade, this.rot[i]);
      this.iEx.setXY(i, u, this.gy[i]);
    }
    this.live = live;
    this.iPos.needsUpdate = true; this.iData.needsUpdate = true; this.iEx.needsUpdate = true;
  }

  dispose() { this.mesh.removeFromParent(); this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}
