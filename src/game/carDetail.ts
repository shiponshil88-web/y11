import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Shared high-detail automotive parts and PBR materials for the stock sedan and the APEX MOTORS cars:
 * clearcoat metallic paint, carbon fibre, tread rubber, drilled brake rotors, honeycomb grille mesh,
 * multi-spoke alloys, projector headlight units, hood vents, diffuser, exhausts and mirrors.
 * All textures are tiny procedural DataTextures generated once. Cars face -z, x = right, y = up.
 */

/* ------------------------------------------------------------------ procedural textures */
function dataTex(S: number, pixel: (u: number, v: number) => [number, number, number, number?], repeat: [number, number] = [1, 1]) {
  const d = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const [r, g, b, a = 255] = pixel(x / S, y / S);
      d.set([r, g, b, a], (y * S + x) * 4);
    }
  const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(...repeat);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}
/** tangent-space normal map from a tileable height function */
function normalFrom(S: number, h: (u: number, v: number) => number, k: number, repeat?: [number, number]) {
  const e = 1 / S;
  return dataTex(S, (u, v) => {
    const dx = (h(u + e, v) - h(u - e, v)) * k, dy = (h(u, v + e) - h(u, v - e)) * k;
    const l = Math.hypot(dx, dy, 1);
    return [(-dx / l * 0.5 + 0.5) * 255, (-dy / l * 0.5 + 0.5) * 255, (1 / l * 0.5 + 0.5) * 255];
  }, repeat);
}
const fract = (x: number) => x - Math.floor(x);

/** 2x2 twill weave: tows alternate between running along u and along v */
function weave(u: number, v: number) {
  const n = 8, i = Math.floor(fract(u) * n), j = Math.floor(fract(v) * n);
  const across = ((i + j) & 3) < 2;
  const t = fract((across ? v : u) * n);
  return { across, h: Math.sin(t * Math.PI) };
}
/** tyre: u runs around the circumference, v across the profile */
function tread(u: number, v: number) {
  const onTread = v > 0.26 && v < 0.74;
  if (!onTread) return 0.8 + (Math.abs(fract(v * 26) - 0.5) < 0.12 ? 0.2 : 0); // sidewall ribs
  const groove = Math.min(Math.abs(v - 0.39), Math.abs(v - 0.5), Math.abs(v - 0.61)) < 0.014;
  const sipe = fract(u * 46 + Math.abs(v - 0.5) * 7) < 0.14; // V-shaped lateral blocks
  return groove || sipe ? 0 : 1;
}

let texCache: ReturnType<typeof makeTex> | null = null;
function makeTex() {
  return {
    carbonN: normalFrom(64, (u, v) => weave(u, v).h, 0.9),
    carbonR: dataTex(64, (u, v) => { const w = weave(u, v); const r = (w.across ? 0.36 : 0.62) * 255; return [r, r, r]; }),
    tyreN: normalFrom(256, tread, 2.2),
    tyreR: dataTex(256, (u, v) => { const r = (tread(u, v) > 0.5 ? 0.82 : 1) * 255; return [r, r, r]; }),
    // drilled + radially brushed rotor (CircleGeometry / cylinder cap UVs: centred on 0.5)
    rotor: dataTex(128, (u, v) => {
      const x = u - 0.5, y = v - 0.5, r = Math.hypot(x, y), a = Math.atan2(y, x);
      const hole = [0.3, 0.385].some((rr, k) => Math.abs(r - rr) < 0.026 && Math.abs(fract((a / (Math.PI * 2)) * 16 + k * 0.5) - 0.5) * (Math.PI * 2 / 16) * r < 0.026);
      const c = hole ? 18 : 150 + 40 * Math.sin(r * 260) + 20 * Math.sin(a * 3);
      return [c, c, c * 1.03];
    }),
    // honeycomb mesh: opaque wires, see-through cells (used with alphaTest)
    mesh: dataTex(64, (u, v) => {
      const hex = (px: number, py: number) => { px = Math.abs(px); py = Math.abs(py); return Math.max(px * 0.866 + py * 0.5, py); };
      const x = u * 1.732, y = v * 2;
      const cell = (ox: number, oy: number) => hex(x - ox - Math.round((x - ox) / 1.732) * 1.732, y - oy - Math.round((y - oy) / 1) * 1);
      const d = Math.min(cell(0, 0), cell(0.866, 0.5));
      return [255, 255, 255, d > 0.37 ? 255 : 0];
    }),
  };
}
const tex = () => (texCache ??= makeTex());

/* ------------------------------------------------------------------ materials */
export const carPaint = (color: number) =>
  new THREE.MeshPhysicalMaterial({ color, metalness: 0.65, roughness: 0.32, clearcoat: 0.95, clearcoatRoughness: 0.12, envMapIntensity: 1.15 });

export function carMaterials(caliperColor: number, rimColor: number) {
  const t = tex();
  return {
    carbon: new THREE.MeshPhysicalMaterial({ color: 0x1b1d22, metalness: 0.35, roughness: 0.9, roughnessMap: t.carbonR, normalMap: t.carbonN, normalScale: new THREE.Vector2(0.6, 0.6), clearcoat: 0.6, clearcoatRoughness: 0.18, envMapIntensity: 0.9 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x131316, roughness: 1, roughnessMap: t.tyreR, normalMap: t.tyreN, metalness: 0 }),
    rim: new THREE.MeshStandardMaterial({ color: rimColor, metalness: 0.85, roughness: 0.24, envMapIntensity: 1.2 }),
    gun: new THREE.MeshStandardMaterial({ color: 0x3c424c, metalness: 0.75, roughness: 0.38 }),
    rotor: new THREE.MeshStandardMaterial({ map: t.rotor, metalness: 0.8, roughness: 0.4 }),
    caliper: new THREE.MeshPhysicalMaterial({ color: caliperColor, metalness: 0.3, roughness: 0.35, clearcoat: 0.8, clearcoatRoughness: 0.15 }),
    chrome: new THREE.MeshStandardMaterial({ color: 0xdfe5ec, roughness: 0.2, metalness: 0.9, envMapIntensity: 1.1 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x07080a, roughness: 0.8, metalness: 0.2 }),
    grille: new THREE.MeshStandardMaterial({ color: 0x6d7580, metalness: 0.8, roughness: 0.35, map: t.mesh, alphaTest: 0.4, side: THREE.DoubleSide }),
    lensCover: new THREE.MeshPhysicalMaterial({ color: 0xcfe4ff, metalness: 0, roughness: 0.03, clearcoat: 1, clearcoatRoughness: 0.02, transparent: true, opacity: 0.16, depthWrite: false, envMapIntensity: 1.6 }),
    amber: new THREE.MeshStandardMaterial({ color: 0x6a3a05, emissive: 0xff9a1a, emissiveIntensity: 0.5, roughness: 0.25 }),
  };
}
export type CarDetailMats = ReturnType<typeof carMaterials>;

/* ------------------------------------------------------------------ helpers */
const add = (parent: THREE.Object3D, geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => {
  const o = new THREE.Mesh(geo, m);
  o.position.set(x, y, z);
  parent.add(o);
  return o;
};
/** box whose UVs are in "texture tiles of `tile` metres", so weave / mesh patterns keep a true scale */
export function uvBox(w: number, h: number, d: number, tile = 0.11) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv, dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let i = 0; i < uv.count; i++) {
    const [a, b] = dims[Math.floor(i / 4)];
    uv.setXY(i, (uv.getX(i) * a) / tile, (uv.getY(i) * b) / tile);
  }
  return g;
}

/**
 * Merge a finished car's static opaque meshes by material (far fewer draw calls).
 * Wheels, the "roof" group, the contact shadow and transparent glass stay separate.
 */
export function mergeStatic(car: THREE.Group) {
  car.updateMatrixWorld(true);
  const inv = car.matrixWorld.clone().invert();
  const buckets = new Map<string, { mat: THREE.Material; cast: boolean; meshes: THREE.Mesh[] }>();
  const visit = (o: THREE.Object3D) => {
    if (o.name === 'roof' || o.name === 'contactShadow' || o.userData.wheel) return;
    if (o instanceof THREE.Mesh && !Array.isArray(o.material) && !o.material.transparent && o.matrixWorld.determinant() > 0) {
      const key = o.material.uuid + (o.castShadow ? 'c' : '');
      let b = buckets.get(key);
      if (!b) buckets.set(key, (b = { mat: o.material, cast: o.castShadow, meshes: [] }));
      b.meshes.push(o);
    }
    o.children.forEach(visit);
  };
  car.children.forEach(visit);
  for (const { mat, cast, meshes } of buckets.values()) {
    if (meshes.length < 2) continue;
    const geos = meshes.map((m) => {
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
      return g.applyMatrix4(inv.clone().multiply(m.matrixWorld));
    });
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    if (!merged) continue;
    meshes.forEach((m) => m.removeFromParent());
    add(car, merged, mat).castShadow = cast;
  }
}

/* ------------------------------------------------------------------ wheels */
/**
 * Factory for a multi-spoke alloy with tread tyre, drilled rotor and caliper. Modelled at radius 0.34 around the x axis
 * (+x = outer face) and scaled to size; geometry is shared by all four wheels of a car (one mesh per material).
 */
export function wheelFactory(M: CarDetailMats, radius: number, spokePairs: number) {
  const parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const put = (m: THREE.Material, g: THREE.BufferGeometry) => {
    let list = parts.get(m);
    if (!list) parts.set(m, (list = []));
    list.push(g.index ? g.toNonIndexed() : g);
  };
  const alongX = (g: THREE.BufferGeometry, x: number) => g.rotateZ(-Math.PI / 2).translate(x, 0, 0);

  // tyre: profile points evenly spread so the tread texture maps across the width
  const profile = [[0.246, -0.108], [0.272, -0.124], [0.304, -0.127], [0.329, -0.112], [0.339, -0.085], [0.34, -0.045], [0.34, 0], [0.34, 0.045], [0.339, 0.085], [0.329, 0.112], [0.304, 0.127], [0.272, 0.124], [0.246, 0.108]];
  put(M.rubber, alongX(new THREE.LatheGeometry(profile.map(([r, h]) => new THREE.Vector2(r, h)), 40), 0));
  put(M.gun, alongX(new THREE.CylinderGeometry(0.248, 0.248, 0.22, 36, 1, true), 0));
  put(M.dark, new THREE.CircleGeometry(0.247, 32).rotateY(Math.PI / 2).translate(0.075, 0, 0));
  // drilled rotor + hat
  put(M.rotor, new THREE.CircleGeometry(0.2, 36).rotateY(Math.PI / 2).translate(0.096, 0, 0));
  put(M.gun, alongX(new THREE.CylinderGeometry(0.085, 0.085, 0.03, 24), 0.098));
  // caliper: an arc straddling the upper front of the rotor
  put(M.caliper, new THREE.RingGeometry(0.135, 0.212, 16, 1, 0.15, 1.15).rotateY(Math.PI / 2).translate(0.108, 0, 0));
  // rim lip (two-step)
  put(M.rim, new THREE.TorusGeometry(0.244, 0.012, 8, 48).rotateY(Math.PI / 2).translate(0.122, 0, 0));
  put(M.gun, new THREE.TorusGeometry(0.228, 0.006, 6, 48).rotateY(Math.PI / 2).translate(0.118, 0, 0));
  // split spokes, fanning out from hub to rim
  for (let k = 0; k < spokePairs; k++) {
    const a = (k / spokePairs) * Math.PI * 2;
    for (const s of [-1, 1]) {
      const spoke = new THREE.BoxGeometry(0.016, 0.19, 0.022).translate(0, 0.095, 0);
      spoke.rotateX(s * 0.12).translate(0, 0, s * 0.012).translate(0, 0.05, 0).rotateX(a).translate(0.126, 0, 0);
      put(M.rim, spoke);
    }
    const nut = alongX(new THREE.CylinderGeometry(0.009, 0.009, 0.012, 6), 0).translate(0.142, 0.038, 0);
    put(M.chrome, nut.rotateX(a + Math.PI / spokePairs));
  }
  put(M.rim, alongX(new THREE.CylinderGeometry(0.058, 0.066, 0.028, 24), 0.126));
  put(M.chrome, alongX(new THREE.CylinderGeometry(0.022, 0.026, 0.012, 16), 0.144));

  const k = radius / 0.34;
  const merged = [...parts].map(([m, list]) => {
    const g = mergeGeometries(list, false)!;
    list.forEach((x) => x.dispose());
    g.scale(1, k, k);
    return [m, g] as const;
  });
  return (width = 1) => {
    const w = new THREE.Group();
    w.userData.wheel = true;
    for (const [m, g] of merged) add(w, g, m).castShadow = m === M.rubber;
    w.scale.x = width;
    return w;
  };
}

/* ------------------------------------------------------------------ headlights */
/** glass headlight unit: dark bowl, chrome reflector rings, LED projector lenses, DRL strip, clear cover. Faces -z. */
export function headlightUnit(M: CarDetailMats, led: THREE.Material, w: number) {
  const g = new THREE.Group();
  add(g, new RoundedBoxGeometry(w, 0.078, 0.07, 2, 0.022), M.dark, 0, 0, 0.012);
  add(g, new THREE.BoxGeometry(w * 0.96, 0.006, 0.05), M.chrome, 0, 0.037, -0.02);
  const n = w > 0.42 ? 3 : 2;
  const ring = new THREE.TorusGeometry(0.025, 0.006, 8, 20);
  const lens = new THREE.SphereGeometry(0.021, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(-Math.PI / 2).scale(1, 1, 0.7);
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * (w * 0.62 / Math.max(1, n - 1));
    add(g, ring, M.chrome, x, -0.008, -0.026);
    add(g, lens, led, x, -0.008, -0.026);
  }
  add(g, new THREE.BoxGeometry(w * 0.9, 0.009, 0.008), led, 0, 0.027, -0.038); // daytime-running LED strip
  add(g, new RoundedBoxGeometry(w + 0.008, 0.086, 0.04, 3, 0.019), M.lensCover, 0, 0, -0.036).renderOrder = 11;
  return g;
}

/** round version for the roadster */
export function roundHeadlight(M: CarDetailMats, led: THREE.Material) {
  const g = new THREE.Group();
  add(g, new THREE.CylinderGeometry(0.118, 0.128, 0.07, 28).rotateX(Math.PI / 2), M.chrome);
  add(g, new THREE.CircleGeometry(0.102, 28).rotateY(Math.PI), M.dark, 0, 0, -0.036);
  add(g, new THREE.TorusGeometry(0.078, 0.005, 8, 32), led, 0, 0, -0.038);
  add(g, new THREE.TorusGeometry(0.046, 0.008, 8, 24), M.chrome, 0, 0, -0.04);
  add(g, new THREE.SphereGeometry(0.04, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(-Math.PI / 2).scale(1, 1, 0.7), led, 0, 0, -0.038);
  add(g, new THREE.SphereGeometry(0.108, 28, 10, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(-Math.PI / 2).scale(1, 1, 0.45), M.lensCover, 0, 0, -0.036).renderOrder = 11;
  return g;
}

/* ------------------------------------------------------------------ body details */
/** honeycomb grille sitting back inside a raised surround; `z` is the body face it is mounted on */
export function recessedGrille(parent: THREE.Object3D, M: CarDetailMats, w: number, h: number, y: number, z: number, frame: THREE.Material = M.chrome) {
  add(parent, new THREE.BoxGeometry(w, h, 0.04), M.dark, 0, y, z + 0.005);
  add(parent, uvBox(w - 0.01, h - 0.01, 0.002, 0.075), M.grille, 0, y, z - 0.018);
  for (const s of [-1, 1]) {
    add(parent, new RoundedBoxGeometry(w + 0.05, 0.022, 0.07, 2, 0.008), frame, 0, y + s * (h / 2 + 0.008), z - 0.022);
    add(parent, new RoundedBoxGeometry(0.024, h + 0.02, 0.07, 2, 0.008), frame, s * (w / 2 + 0.012), y, z - 0.022);
  }
}

/** sculpted extractor vent on the hood / engine cover: raised lips, dark throat, angled louvres. `slope` = dy/dz of the skin */
export function hoodVent(parent: THREE.Object3D, M: CarDetailMats, paint: THREE.Material, x: number, y: number, z: number, slope: number, yaw = 0) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.set(-Math.atan(slope), yaw, 0, 'YXZ');
  add(g, new THREE.BoxGeometry(0.15, 0.012, 0.36), M.dark, 0, 0.002, 0);
  for (let i = 0; i < 5; i++) add(g, uvBox(0.14, 0.008, 0.035), M.carbon, 0, 0.012, -0.13 + i * 0.065).rotation.x = -0.45;
  for (const s of [-1, 1]) add(g, new RoundedBoxGeometry(0.022, 0.03, 0.4, 2, 0.009), paint, s * 0.086, 0.006, 0).castShadow = true;
  add(g, new RoundedBoxGeometry(0.19, 0.022, 0.028, 2, 0.008), paint, 0, 0.006, 0.194);
  parent.add(g);
}

/** carbon rear diffuser: raked floor plate, vertical fins, end strakes */
export function diffuser(parent: THREE.Object3D, M: CarDetailMats, w: number, y: number, z: number) {
  add(parent, uvBox(w, 0.025, 0.34), M.carbon, 0, y - 0.035, z - 0.08).rotation.x = -0.24;
  add(parent, uvBox(w, 0.1, 0.05), M.carbon, 0, y + 0.015, z - 0.04);
  for (let i = -3; i <= 3; i++) add(parent, uvBox(0.014, 0.1, 0.3), M.carbon, (i * w) / 7.4, y - 0.045, z - 0.035).rotation.x = -0.24;
}

/** one polished exhaust pipe: outer tube, rolled lip, sooty inner sleeve */
export function exhaustPipe(parent: THREE.Object3D, M: CarDetailMats, x: number, y: number, z: number, r: number) {
  add(parent, new THREE.CylinderGeometry(r, r, 0.16, 24, 1, true).rotateX(Math.PI / 2), M.chrome, x, y, z);
  add(parent, new THREE.TorusGeometry(r - 0.004, 0.006, 8, 24), M.chrome, x, y, z + 0.08);
  add(parent, new THREE.RingGeometry(r * 0.62, r - 0.004, 24), M.gun, x, y, z + 0.072);
  add(parent, new THREE.CircleGeometry(r * 0.64, 20), M.dark, x, y, z + 0.068);
}

/** aerodynamic side mirror on a stalk, with indicator strip and angled glass (s = side) */
export function sideMirror(parent: THREE.Object3D, M: CarDetailMats, shell: THREE.Material, glass: THREE.Material, s: number, x: number, y: number, z: number) {
  const cap = add(parent, new THREE.SphereGeometry(1, 24, 16, 0, Math.PI * 2, 0, Math.PI), shell, x, y, z);
  cap.scale.set(0.085, 0.056, 0.092);
  cap.castShadow = true;
  add(parent, uvBox(0.14, 0.022, 0.085), M.carbon, x, y - 0.048, z + 0.035);
  add(parent, new RoundedBoxGeometry(0.155, 0.098, 0.022, 3, 0.01), M.dark, x, y, z + 0.082).rotation.y = -s * 0.14;
  add(parent, new THREE.PlaneGeometry(0.135, 0.078), glass, x - s * 0.002, y, z + 0.0945).rotation.y = -s * 0.14;
  add(parent, new THREE.BoxGeometry(0.1, 0.008, 0.012), M.amber, x + s * 0.012, y + 0.006, z - 0.09).rotation.y = -s * 0.3;
  const stalk = add(parent, new RoundedBoxGeometry(0.13, 0.022, 0.055, 2, 0.008), M.dark, x - s * 0.085, y - 0.055, z + 0.02);
  stalk.rotation.z = s * 0.35;
}
