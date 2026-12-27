import * as THREE from 'three';

/**
 * Matte road surfaces (asphalt + painted markings): dry at every time of day.
 * three.js ignores `envMapIntensity` on materials that rely on `scene.environment`,
 * so each road material is handed the sky map explicitly (roughness 0.94, metalness 0, envMapIntensity 0.08).
 * At night the paint only gets a mild albedo lift; the player's headlights do the rest.
 */
let env: THREE.Texture | null = null;
const paints: { mat: THREE.MeshStandardMaterial; base: THREE.Color }[] = [];

export function setMatteEnv(texture: THREE.Texture) {
  env = texture;
  paints.length = 0;
}

export function makeMatte<T extends THREE.MeshStandardMaterial>(mat: T): T {
  mat.roughness = 0.94;
  mat.metalness = 0;
  mat.envMap = env;
  mat.envMapIntensity = 0.08;
  mat.emissive.set(0x000000);
  mat.emissiveIntensity = 0;
  return mat;
}

/**
 * Road surfaces are lit by the headlights at a grazing angle, where a pure cosine law leaves them black.
 * Real tarmac scatters much of that light back, so add a diffuse term that follows the spot lights'
 * inverse-square + cone attenuation, rolled off within a few metres of the bumper (like a real beam pattern) (the player's car is the only source of SpotLights in the game).
 */
export const headlightResponse = (gain: number) => /* glsl */ `
  #include <lights_fragment_begin>
  #if NUM_SPOT_LIGHTS > 0
  {
    IncidentLight hlLight;
    for (int i = 0; i < NUM_SPOT_LIGHTS; i++) {
      getSpotLightInfo(spotLights[i], geometryPosition, hlLight);
      vec3 hlD = spotLights[i].position - geometryPosition;
      float hlNear = dot(hlD, hlD) / (dot(hlD, hlD) + 30.0);
      // boost the grazing-angle response, and take back the standard cosine term close to the lamp
      reflectedLight.directDiffuse += hlLight.color * material.diffuseColor * RECIPROCAL_PI
        * (${gain.toFixed(2)} * hlNear - saturate(dot(geometryNormal, hlLight.direction)) * (1.0 - hlNear));
    }
  }
  #endif
`;

/** matte road paint (lane lines, crosswalks, arrows) */
export function makePaint<T extends THREE.MeshStandardMaterial>(mat: T): T {
  paints.push({ mat, base: mat.color.clone() });
  mat.customProgramCacheKey = () => 'road-paint-headlit';
  mat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_begin>', headlightResponse(0.7));
  };
  return makeMatte(mat);
}

/** dayF: 1 = full daylight, 0 = night */
export function updateMatte(dayF: number) {
  for (const p of paints) p.mat.color.copy(p.base).multiplyScalar(1 + 1.6 * (1 - dayF));
}
