import * as THREE from 'three';

/**
 * Dynamic image-based lighting: a tiny procedural HDR sky (sun, sunset band, starlight, night city glow) is rendered
 * into a cube map and PMREM-filtered INTO THE SAME render target, so `scene.environment` and every material that
 * holds this texture update automatically.
 */
export interface IBLState {
  top: THREE.Color; hor: THREE.Color; sun: THREE.Color; sunDir: THREE.Vector3; sunGlow: number; star: number; neon: number;
}
export interface IBL {
  texture: THREE.Texture;
  update: (s: IBLState, now: number) => void;
  dispose: () => void;
}

export function createIBL(renderer: THREE.WebGLRenderer, initial: IBLState): IBL {
  const uniforms = {
    top: { value: new THREE.Color() }, hor: { value: new THREE.Color() }, sunCol: { value: new THREE.Color() },
    sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunGlow: { value: 0 }, night: { value: 0 }, neon: { value: 0 }, sunUp: { value: 1 },
  };
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, uniforms,
    vertexShader: `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform vec3 top; uniform vec3 hor; uniform vec3 sunCol; uniform vec3 sunDir;
      uniform float sunGlow; uniform float night; uniform float neon; uniform float sunUp;
      varying vec3 vDir;
      float h21(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main(){
        vec3 d = normalize(vDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 c = mix(hor, top, pow(h, 0.55));
        // moonlit / starlit floor so glass and paint never turn black at night
        c += vec3(0.028, 0.04, 0.085) * night;
        float s = max(dot(d, sunDir), 0.0);
        c += sunCol * (pow(s, 6.0) * 0.45 * sunGlow + pow(s, 60.0) * 1.2 + smoothstep(0.995, 0.999, s) * 7.0) * sunUp;
        // stars
        vec2 sp = floor(vec2(atan(d.z, d.x) * 30.0, d.y * 48.0));
        c += vec3(0.7, 0.8, 1.0) * step(0.975, h21(sp)) * night * 1.6 * step(0.1, d.y);
        // below the horizon: dim ground bounce
        vec3 ground = mix(hor * 0.22, vec3(0.018, 0.016, 0.022), night);
        c = mix(c, ground, smoothstep(0.0, -0.12, d.y));
        // city skyline band: lit windows + neon patches
        float band = smoothstep(-0.08, 0.02, d.y) * (1.0 - smoothstep(0.08, 0.34, d.y));
        float a = atan(d.z, d.x);
        vec2 cell = floor(vec2(a * 14.0, d.y * 30.0));
        float r = h21(cell + 3.1);
        vec3 nc = r < 0.3 ? vec3(1.0, 0.15, 0.7) : (r < 0.55 ? vec3(0.1, 0.75, 1.0) : vec3(1.0, 0.62, 0.3));
        c += nc * band * step(0.45, h21(cell)) * 0.55 * neon;
        c += vec3(0.16, 0.09, 0.14) * band * neon;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const scene = new THREE.Scene();
  const dome = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), mat);
  scene.add(dome);
  const cubeRT = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType });
  const cubeCam = new THREE.CubeCamera(0.1, 50, cubeRT);
  const pmrem = new THREE.PMREMGenerator(renderer);
  let target: THREE.WebGLRenderTarget | null = null;

  const sig = new Float32Array(14);
  let last = -1e9;
  const render = (s: IBLState) => {
    uniforms.top.value.copy(s.top); uniforms.hor.value.copy(s.hor); uniforms.sunCol.value.copy(s.sun);
    uniforms.sunDir.value.copy(s.sunDir).normalize(); uniforms.sunGlow.value = s.sunGlow; uniforms.night.value = s.star;
    uniforms.neon.value = Math.min(1, s.neon / 3.2);
    uniforms.sunUp.value = THREE.MathUtils.clamp((s.sunDir.y + 0.06) / 0.14, 0, 1);
    cubeCam.update(renderer, scene);
    target = pmrem.fromCubemap(cubeRT.texture, target as unknown as THREE.WebGLCubeRenderTarget | null); // reuses the same target (typings are too narrow)
  };
  render(initial);

  return {
    texture: target!.texture,
    update(s, now) {
      if (now - last < 0.75) return;
      const v = [s.top.r, s.top.g, s.top.b, s.hor.r, s.hor.g, s.hor.b, s.sun.r, s.sun.g, s.sun.b, s.sunDir.x, s.sunDir.y, s.sunGlow, s.star, s.neon];
      let diff = 0;
      for (let i = 0; i < v.length; i++) diff += Math.abs(v[i] - sig[i]);
      if (diff < 0.05) return;
      sig.set(v);
      last = now;
      render(s);
    },
    dispose() {
      pmrem.dispose(); cubeRT.dispose(); target?.dispose(); mat.dispose(); dome.geometry.dispose();
    },
  };
}
