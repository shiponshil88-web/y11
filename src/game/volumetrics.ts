import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, rr } from './math';

/**
 * Volumetric light shafts: layered additive Fresnel-faded cones with drifting dust motes.
 *  - warm cones under every avenue streetlamp (night)
 *  - coloured cones spilling from the lower LED billboards (night)
 *  - long slanted sun shafts between the skyscrapers, aligned to the low sun (sunset)
 */
export interface LampSpot { x: number; y: number; z: number }
export interface BoardSpot { x: number; y: number; z: number; nx: number; nz: number; w: number }
export interface Volumetrics {
  update: (t: number, lamp: number, neon: number, sunset: number, sunDir: THREE.Vector3, fogDensity: number) => void;
}

const FRAG = /* glsl */ `
  uniform float uTime; uniform float uIntensity; uniform float uFog;
  varying vec3 vW; varying vec3 vN; varying float vH; varying vec3 vC;
  float h3(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float n3(vec3 x){
    vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  void main(){
    vec3 toCam = cameraPosition - vW;
    float dist = length(toCam);
    float fres = pow(abs(dot(normalize(vN), toCam / dist)), 2.2);
    float haze = 0.72 + 0.55 * n3(vW * 0.55 + vec3(uTime * 0.12, -uTime * 0.22, uTime * 0.07));
    float mote = smoothstep(0.82, 0.95, n3(vW * 3.2 + vec3(uTime * 0.35, -uTime * 0.18, -uTime * 0.27))) * (1.0 - smoothstep(14.0, 60.0, dist));
    float along = smoothstep(0.0, 0.06, vH) * pow(clamp(1.0 - vH, 0.0, 1.0), 1.25);
    float nearFade = smoothstep(3.0, 18.0, dist);
    float fogF = exp(-pow(uFog * dist, 2.0));
    float a = uIntensity * fres * along * (haze + mote * 1.8) * nearFade * fogF;
    gl_FragColor = vec4(vC, a);
  }
`;

const CONE_VS = /* glsl */ `
  attribute float aH; attribute vec3 aCol;
  varying vec3 vW; varying vec3 vN; varying float vH; varying vec3 vC;
  void main(){
    vH = aH; vC = aCol; vN = normal;
    vW = position;
    gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  }
`;

const BEAM_VS = /* glsl */ `
  attribute vec3 aBase; attribute vec2 aSize; attribute float aH; attribute vec3 aCol;
  uniform vec3 uDir;
  varying vec3 vW; varying vec3 vN; varying float vH; varying vec3 vC;
  void main(){
    vec3 side = normalize(cross(uDir, vec3(0.0, 1.0, 0.0)));
    vec3 up2 = cross(side, uDir);
    vec3 radial = side * position.x + up2 * position.z;
    vec3 wp = aBase + uDir * (aH * aSize.y) + radial * aSize.x * (1.15 - 0.3 * aH);
    vN = radial; vW = wp; vC = aCol;
    vH = 1.0 - aH; // bright up at the source, dissolving towards the street
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  }
`;

function material(vs: string, extra: Record<string, THREE.IUniform> = {}) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uIntensity: { value: 0 }, uFog: { value: 0.001 }, ...extra },
    vertexShader: vs, fragmentShader: FRAG,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.FrontSide, fog: false,
  });
}

/** open cone from `a` (narrow, radius ra) down to `b` (wide, radius rb) */
function cone(a: THREE.Vector3, b: THREE.Vector3, ra: number, rb: number, color: THREE.Color): THREE.BufferGeometry {
  const dir = a.clone().sub(b);
  const len = dir.length();
  const g = new THREE.CylinderGeometry(ra, rb, len, 14, 4, true);
  const pos = g.attributes.position;
  const h = new Float32Array(pos.count), col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    h[i] = 0.5 - pos.getY(i) / len; // 0 at the lamp, 1 at the ground
    col.set([color.r, color.g, color.b], i * 3);
  }
  g.setAttribute('aH', new THREE.BufferAttribute(h, 1));
  g.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return g;
}

export function buildVolumetrics(root: THREE.Group, lamps: LampSpot[], boards: BoardSpot[], beamBases: { x: number; z: number }[]): Volumetrics {
  const r = mulberry32(31337);
  const mkMesh = (geos: THREE.BufferGeometry[], mat: THREE.ShaderMaterial) => {
    if (!geos.length) return null;
    const g = mergeGeometries(geos, false)!;
    geos.forEach((x) => x.dispose());
    const m = new THREE.Mesh(g, mat);
    m.renderOrder = 8;
    m.visible = false;
    root.add(m);
    return m;
  };

  // streetlamps: a wide soft shaft plus a tighter bright core
  const warm = new THREE.Color(1.0, 0.64, 0.3);
  const lampGeos: THREE.BufferGeometry[] = [];
  for (const l of lamps) {
    const a = new THREE.Vector3(l.x, l.y, l.z), b = new THREE.Vector3(l.x, 0.1, l.z);
    lampGeos.push(cone(a, b, 0.45, 5.2, warm), cone(a, b, 0.25, 2.3, warm));
  }
  const lampMesh = mkMesh(lampGeos, material(CONE_VS));

  const NEON = [new THREE.Color(1.0, 0.16, 0.72), new THREE.Color(0.12, 0.82, 1.0), new THREE.Color(1.0, 0.66, 0.14), new THREE.Color(0.55, 0.32, 1.0)];
  const boardGeos = boards.map((s) => {
    const a = new THREE.Vector3(s.x, s.y, s.z), b = new THREE.Vector3(s.x + s.nx * 11, 0.15, s.z + s.nz * 11);
    return cone(a, b, Math.min(3.2, s.w * 0.16), Math.min(9, s.w * 0.42), NEON[Math.floor(r() * NEON.length)]);
  });
  const boardMesh = mkMesh(boardGeos, material(CONE_VS));

  // sun shafts: instanced by hand (one merged buffer, direction applied in the vertex shader)
  const beamGeos = beamBases.map((b) => {
    const g = new THREE.CylinderGeometry(1, 1, 1, 12, 6, true);
    g.deleteAttribute('uv');
    const pos = g.attributes.position, n = pos.count;
    const base = new Float32Array(n * 3), size = new Float32Array(n * 2), h = new Float32Array(n), col = new Float32Array(n * 3);
    const rad = rr(r, 2.5, 7.5), len = rr(r, 110, 190), tint = rr(r, 0.4, 0.62);
    for (let i = 0; i < n; i++) {
      h[i] = pos.getY(i) + 0.5;
      pos.setY(i, 0);
      base.set([b.x, 0, b.z], i * 3);
      size.set([rad, len], i * 2);
      col.set([1.0, tint, 0.2], i * 3);
    }
    g.setAttribute('aBase', new THREE.BufferAttribute(base, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 2));
    g.setAttribute('aH', new THREE.BufferAttribute(h, 1));
    g.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
    return g;
  });
  const uDir = { value: new THREE.Vector3(-1, 0.3, 0).normalize() };
  const beamMat = material(BEAM_VS, { uDir });
  beamMat.side = THREE.DoubleSide;
  const beamMesh = mkMesh(beamGeos, beamMat);
  if (beamMesh) beamMesh.frustumCulled = false;

  const set = (m: THREE.Mesh | null, k: number, t: number, fog: number) => {
    if (!m) return;
    m.visible = k > 0.004;
    const u = (m.material as THREE.ShaderMaterial).uniforms;
    u.uIntensity.value = k; u.uTime.value = t; u.uFog.value = fog;
  };

  return {
    update(t, lamp, neon, sunset, sunDir, fogDensity) {
      set(lampMesh, 0.11 * lamp * lamp, t, fogDensity);
      set(boardMesh, 0.075 * THREE.MathUtils.clamp((neon - 0.6) / 2.6, 0, 1), t, fogDensity);
      set(beamMesh, 0.085 * sunset, t, fogDensity);
      // keep a visible slant even when the sun touches the horizon
      uDir.value.set(sunDir.x, Math.max(sunDir.y, 0.3), sunDir.z).normalize();
    },
  };
}
