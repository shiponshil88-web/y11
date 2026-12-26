import * as THREE from 'three';

/**
 * Matte road surfaces (asphalt + painted markings).
 * three.js ignores `envMapIntensity` on materials that rely on `scene.environment`,
 * so each road material is handed the sky map explicitly.
 *  - daytime: strictly matte (roughness 0.92, metalness 0, envMapIntensity 0.15, no emissive)
 *  - night: asphalt reflections return, and paint gets a retro-reflective albedo lift (still no emissive)
 */
let env: THREE.Texture | null = null;
const surfaces: THREE.MeshStandardMaterial[] = [];
const paints: { mat: THREE.MeshStandardMaterial; base: THREE.Color }[] = [];

export function setMatteEnv(texture: THREE.Texture) {
  env = texture;
  surfaces.length = 0;
  paints.length = 0;
}

export function makeMatte<T extends THREE.MeshStandardMaterial>(mat: T): T {
  mat.roughness = 0.92;
  mat.metalness = 0;
  mat.envMap = env;
  mat.envMapIntensity = 0.15;
  mat.emissive.set(0x000000);
  mat.emissiveIntensity = 0;
  surfaces.push(mat);
  return mat;
}

/** matte road paint (lane lines, crosswalks, arrows) */
export function makePaint<T extends THREE.MeshStandardMaterial>(mat: T): T {
  paints.push({ mat, base: mat.color.clone() });
  return makeMatte(mat);
}

/** dayF: 1 = full daylight, 0 = night */
export function updateMatte(dayF: number) {
  for (const m of surfaces) m.envMapIntensity = THREE.MathUtils.lerp(0.9, 0.15, dayF);
  for (const p of paints) p.mat.color.copy(p.base).multiplyScalar(1 + 5 * (1 - dayF));
}
