import * as THREE from 'three';

/**
 * Lightweight view-dependent subsurface scattering (backlit translucency + wrap lighting).
 * A few extra fragment instructions injected with `onBeforeCompile`; no extra passes, lights or render targets.
 * The sun direction / colour are shared uniforms, refreshed once per frame by the engine.
 */
export const sssUniforms = {
  uSssSunDir: { value: new THREE.Vector3(0, 1, 0) },
  /** sun colour x scattering amount: black at night, strongest while the sun is low (morning / sunset) */
  uSssSun: { value: new THREE.Color(0, 0, 0) },
};

export function updateSSS(sunDir: THREE.Vector3, sunColor: THREE.Color, elev: number) {
  const up = THREE.MathUtils.clamp((elev + 0.02) / 0.1, 0, 1);
  const low = 1 - THREE.MathUtils.smoothstep(elev, 0.2, 0.8);
  sssUniforms.uSssSunDir.value.copy(sunDir).normalize();
  sssUniforms.uSssSun.value.copy(sunColor).multiplyScalar(up * (0.25 + 0.75 * low));
}

export interface SSSOpts {
  tint: number;
  strength: number;
  /** wrap-lighting amount on faces turned away from the sun */
  wrap?: number;
  /** tightness of the look-into-the-sun lobe */
  power?: number;
  /** optional GLSL float expression (0..1) restricting where the effect applies */
  mask?: string;
}

/** light scattering through sand crests: strongest on slopes leaning away from the low sun */
export const SAND_SSS: SSSOpts = {
  tint: 0xff9a3c, strength: 0.55, wrap: 0.15, power: 3,
  mask: '0.16 + 0.84 * clamp(-dot(inverseTransformDirection(normal, viewMatrix).xz, normalize(uSssSunDir.xz + 1e-4)) * 3.5, 0.0, 1.0)',
};
export const LEAF_SSS: SSSOpts = { tint: 0xd4f25a, strength: 1.0, wrap: 0.5, power: 3 };
export const GRASS_SSS: SSSOpts = { tint: 0xd8ee55, strength: 0.75, wrap: 0.4, power: 3 };
export const SKIN_SSS: SSSOpts = { tint: 0xff5a3c, strength: 0.6, wrap: 0.45, power: 3 };

/** patch a lit material (Standard / Physical / Lambert), keeping any shader patch it already has */
export function applySSS<T extends THREE.Material>(mat: T, o: SSSOpts): T {
  const prevCompile = mat.onBeforeCompile;
  const baseKey = mat.customProgramCacheKey(); // read before replacing onBeforeCompile
  const uTint = { value: new THREE.Color(o.tint) };
  const uParams = { value: new THREE.Vector3(o.strength, o.wrap ?? 0.4, o.power ?? 3) };
  mat.customProgramCacheKey = () => `${baseKey}|sss|${o.mask ?? ''}`;
  mat.onBeforeCompile = (sh, renderer) => {
    prevCompile.call(mat, sh, renderer);
    Object.assign(sh.uniforms, sssUniforms, { uSssTint: uTint, uSssParams: uParams });
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', 'uniform vec3 uSssSunDir; uniform vec3 uSssSun; uniform vec3 uSssTint; uniform vec3 uSssParams;\nvoid main() {')
      .replace('#include <opaque_fragment>', `
        {
          vec3 sssL = normalize(mat3(viewMatrix) * uSssSunDir);
          vec3 sssV = normalize(vViewPosition);
          float sssBack = pow(clamp(dot(sssV, -normalize(sssL + normal * 0.3)), 0.0, 1.0), uSssParams.z);
          float sssWrap = clamp((dot(-normal, sssL) + uSssParams.y) / (1.0 + uSssParams.y), 0.0, 1.0);
          float sssMask = ${o.mask ?? '1.0'};
          outgoingLight += uSssSun * uSssTint * (diffuseColor.rgb * 1.6 + 0.018) * (sssBack * 1.5 + sssWrap * 0.35) * uSssParams.x * sssMask;
        }
        #include <opaque_fragment>`);
  };
  mat.needsUpdate = true;
  return mat;
}
