import { applySSS, sssUniforms, LEAF_SSS, SAND_SSS } from './sss';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONN_Z } from './route';
import { RING_IN, BEACH_X0, WATER_Y, SHORE_X, BEACH_HZ, PIER, sandH, nodeZ, NODES } from './config';
import { makeCanvas, mulberry32, rr, type Rng } from './math';
import { sdRoundBox } from './geom';
import type { Cave } from './cave';

/** minimal obstacle shape (structurally identical to city.ts `Obstacle`, declared here to avoid an import cycle) */
export interface BeachObstacle {
  minx: number; maxx: number; minz: number; maxz: number;
  sd: (x: number, z: number) => number;
}

export interface BeachEnv {
  top: THREE.Color; hor: THREE.Color; sunDir: THREE.Vector3; sunCol: THREE.Color; sunGlow: number; sunVis: number;
  moonDir: THREE.Vector3; moonI: number; light: number; lamp: number;
}

export interface Beach {
  update: (t: number, env: BeachEnv) => void;
  map: {
    palms: [number, number][]; umbrellas: { x: number; z: number; c: string }[];
    sandX0: number; shoreX: number; pier: { x0: number; x1: number; hw: number; headX0: number; headX1: number; headHw: number };
  };
}

const SAND = '#e6ccb2';

/* ------------------------------------------------------------------ textures */
function sandTexture() {
  const S = 256, c = makeCanvas(S, S), g = c.getContext('2d')!;
  g.fillStyle = '#f6f6f6';
  g.fillRect(0, 0, S, S);
  const r = mulberry32(77);
  // soft wind ripples
  g.lineWidth = 3;
  for (let k = 0; k < 14; k++) {
    g.strokeStyle = `rgba(190,190,190,${0.08 + r() * 0.1})`;
    g.beginPath();
    const y0 = r() * S, a = 2 + r() * 4, ph = r() * 6;
    for (let x = 0; x <= S; x += 8) g.lineTo(x, y0 + Math.sin(x / 28 + ph) * a);
    g.stroke();
  }
  // grains
  for (let k = 0; k < 5200; k++) {
    const v = 175 + Math.floor(r() * 80);
    g.fillStyle = `rgba(${v},${v},${v},${0.35 + r() * 0.4})`;
    g.fillRect(r() * S, r() * S, 1 + r() * 1.4, 1 + r() * 1.4);
  }
  for (let k = 0; k < 260; k++) {
    g.fillStyle = 'rgba(120,120,120,.22)';
    g.fillRect(r() * S, r() * S, 1.5, 1.5);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function plankTexture(repX: number, repY: number) {
  const S = 256, c = makeCanvas(S, S), g = c.getContext('2d')!;
  const r = mulberry32(31);
  const n = 8, pw = S / n;
  for (let i = 0; i < n; i++) {
    const l = 52 + r() * 14;
    g.fillStyle = `hsl(${28 + r() * 8},${34 + r() * 10}%,${l}%)`;
    g.fillRect(i * pw, 0, pw, S);
    for (let k = 0; k < 14; k++) { // grain running across the deck
      g.fillStyle = `rgba(60,36,18,${0.08 + r() * 0.1})`;
      g.fillRect(i * pw + 2 + r() * (pw - 4), 0, 1, S);
    }
    g.fillStyle = 'rgba(30,18,8,.85)'; // gap between boards
    g.fillRect(i * pw, 0, 2.5, S);
    for (let k = 0; k < 2; k++) { // nails
      g.fillStyle = 'rgba(25,20,18,.7)';
      g.fillRect(i * pw + pw / 2, 14 + k * (S - 28), 2.5, 2.5);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repX, repY);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** pale full moon (sprite texture) */
export function moonTex() {
  const S = 256, c = makeCanvas(S, S), g = c.getContext('2d')!;
  const halo = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  halo.addColorStop(0, 'rgba(210,225,255,.55)');
  halo.addColorStop(0.2, 'rgba(180,205,255,.25)');
  halo.addColorStop(1, 'rgba(150,180,255,0)');
  g.fillStyle = halo;
  g.fillRect(0, 0, S, S);
  const disc = g.createRadialGradient(118, 116, 4, 128, 128, 34);
  disc.addColorStop(0, '#ffffff');
  disc.addColorStop(1, '#d7e2ff');
  g.fillStyle = disc;
  g.beginPath(); g.arc(128, 128, 32, 0, Math.PI * 2); g.fill();
  g.fillStyle = 'rgba(140,160,200,.28)';
  for (const [x, y, rad] of [[116, 118, 8], [140, 134, 6], [124, 142, 5], [141, 112, 4]]) {
    g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* ------------------------------------------------------------------ small geometry helpers */
/** non-indexed copy with a vertex colour per triangle (so everything can be merged into one mesh) */
function paint(g: THREE.BufferGeometry, color: (tri: number) => THREE.Color): THREE.BufferGeometry {
  const ni = g.index ? g.toNonIndexed() : g;
  const n = ni.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let v = 0; v < n; v++) {
    const c = color(Math.floor(v / 3));
    arr.set([c.r, c.g, c.b], v * 3);
  }
  ni.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return ni;
}
const solid = (hex: string) => { const c = new THREE.Color(hex); return () => c; };
const M4 = (x: number, y: number, z: number, yaw = 0, sx = 1, sy = sx, sz = sx) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)), new THREE.Vector3(sx, sy, sz));

/* ------------------------------------------------------------------ palm tree (template geometries, instanced) */
export function palmTemplates() {
  const H = 8.2, LEAN = 1.7;
  const centre = (t: number): [number, number] => [LEAN * t * t, H * t];
  // trunk: a gently curved, ringed column
  const rings = 14, seg = 8;
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  const c0 = new THREE.Color('#8d6b49'), c1 = new THREE.Color('#6a4e34');
  for (let i = 0; i <= rings; i++) {
    const t = i / rings, [cx, cy] = centre(t);
    const rad = (0.36 - 0.17 * t) * (1 + (i % 2 ? 0.07 : 0)) + (t < 0.08 ? 0.12 * (1 - t / 0.08) : 0);
    const cc = i % 2 ? c0 : c1;
    for (let k = 0; k < seg; k++) {
      const a = (k / seg) * Math.PI * 2;
      pos.push(cx + Math.cos(a) * rad, cy, Math.sin(a) * rad);
      col.push(cc.r, cc.g, cc.b);
    }
  }
  for (let i = 0; i < rings; i++)
    for (let k = 0; k < seg; k++) {
      const a = i * seg + k, b = i * seg + ((k + 1) % seg), c = (i + 1) * seg + k, d = (i + 1) * seg + ((k + 1) % seg);
      idx.push(a, c, b, b, c, d);
    }
  const trunk = new THREE.BufferGeometry();
  trunk.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  trunk.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  trunk.setIndex(idx);
  trunk.computeVertexNormals();

  // fronds: feather-shaped strips with serrated edges, arching up and then drooping
  const [topX, topY] = centre(1);
  const fp: number[] = [], fc: number[] = [], fi: number[] = [];
  const base = new THREE.Color('#1c5a2a'), tip = new THREE.Color('#58a444'), tmp = new THREE.Color();
  const NF = 11, K = 12;
  for (let f = 0; f < NF; f++) {
    const yaw = (f / NF) * Math.PI * 2 + (f % 2) * 0.28;
    const L = 3.7 + (f % 3) * 0.35, rise = 1.7 + (f % 3) * 0.9, droop = 3.1 + (f % 2) * 0.4;
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    const v0 = fp.length / 3;
    for (let k = 0; k <= K; k++) {
      const s = k / K;
      const lx = L * s, ly = rise * s - droop * s * s;
      const w = 0.95 * Math.pow(Math.sin(Math.PI * Math.min(1, s * 1.08)), 0.8) * (k % 2 ? 0.55 : 1) + 0.02;
      for (const side of [1, -1]) {
        const lz = side * w, ly2 = ly - 0.3 * w; // V-shaped leaflets
        // rotate (lx, lz) about Y by yaw
        fp.push(topX + lx * cs + lz * sn, topY + ly2, -lx * sn + lz * cs);
        tmp.copy(base).lerp(tip, s);
        fc.push(tmp.r, tmp.g, tmp.b);
      }
    }
    for (let k = 0; k < K; k++) {
      const a = v0 + k * 2;
      fi.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const fronds = new THREE.BufferGeometry();
  fronds.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3));
  fronds.setAttribute('color', new THREE.Float32BufferAttribute(fc, 3));
  fronds.setIndex(fi);
  fronds.computeVertexNormals();
  return { trunk, fronds };
}

/* ------------------------------------------------------------------ ocean shader */
const WATER_VS = /* glsl */ `
  varying vec3 vW;
  void main(){
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vW = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;

const WATER_FS = /* glsl */ `
  uniform vec3 uSssSun;
  uniform float uTime;
  uniform vec3 uDeep; uniform vec3 uShallow;
  uniform vec3 uTop; uniform vec3 uHor;
  uniform vec3 uSunDir; uniform vec3 uSunCol; uniform float uSunGlow; uniform float uSunVis;
  uniform vec3 uMoonDir; uniform float uMoonI;
  uniform float uLight;
  varying vec3 vW;

  float sandH(float x){
    float d = -x;
    if (d <= 560.0) return 0.0;
    float u = clamp((d - 560.0) / 80.0, 0.0, 1.0);
    float h = -1.3 * u * u * (3.0 - 2.0 * u);
    if (d > 640.0) h -= (d - 640.0) * 0.012;
    return max(h, -3.2);
  }
  float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vnoise(vec2 p){
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  vec3 skyCol(vec3 d){
    float h = clamp(d.y, 0.0, 1.0);
    vec3 c = mix(uHor, uTop, pow(h, 0.55));
    c = mix(c, uHor, exp(-h * 16.0) * 0.55);
    float s = max(dot(d, normalize(uSunDir)), 0.0);
    c += uSunCol * (pow(s, 5.0) * 0.30 + pow(s, 40.0) * 0.55) * uSunGlow;
    return c;
  }
  vec2 waveGrad(vec2 p, float t){
    vec2 g = vec2(0.0);
    vec2 d1 = vec2(0.95, 0.31), d2 = vec2(0.80, -0.60), d3 = vec2(0.99, 0.12), d4 = vec2(0.55, 0.83), d5 = vec2(0.90, -0.43);
    g += d1 * 0.050 * cos(dot(p, d1) * 0.35 - t * 0.9);
    g += d2 * 0.040 * cos(dot(p, d2) * 0.62 - t * 1.3);
    g += d3 * 0.034 * cos(dot(p, d3) * 1.10 - t * 1.8);
    g += d4 * 0.028 * cos(dot(p, d4) * 1.90 - t * 2.4);
    g += d5 * 0.022 * cos(dot(p, d5) * 3.30 - t * 3.1);
    g += (vec2(vnoise(p * 2.3 + vec2(t * 0.35, 0.0)), vnoise(p * 2.3 + 17.0 + vec2(0.0, -t * 0.3))) - 0.5) * 0.12;
    return g;
  }
  void main(){
    vec3 V = vW - cameraPosition;
    float dist = length(V);
    vec3 I = V / dist;
    float t = uTime;
    vec2 g = waveGrad(vW.xz, t) / (1.0 + dist * 0.0035);
    vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
    float cosT = max(dot(n, -I), 0.0);
    float F = 0.03 + 0.97 * pow(1.0 - cosT, 5.0);
    vec3 r = reflect(I, n);
    r.y = abs(r.y);

    float dep = max(${WATER_Y.toFixed(2)} - sandH(vW.x), 0.0); // water depth above the sand
    vec3 body = mix(uDeep, uShallow, exp(-dep * 1.1) * 0.9);
    vec3 refl = skyCol(r);
    vec3 col = mix(body, refl, clamp(F * 0.92, 0.0, 1.0));

    // sun glitter (the sunset path over the sea) and moonlight shimmer
    float sd = max(dot(r, normalize(uSunDir)), 0.0);
    col += uSunCol * (pow(sd, 700.0) * 16.0 + pow(sd, 120.0) * 1.1 + pow(sd, 14.0) * 0.12 * uSunGlow) * uSunVis;
    float md = max(dot(r, normalize(uMoonDir)), 0.0);
    vec3 moonCol = vec3(0.72, 0.82, 1.0);
    col += moonCol * (pow(md, 900.0) * 14.0 + pow(md, 90.0) * 0.8 + pow(md, 12.0) * 0.07) * uMoonI;

    // subsurface scattering: sunlight passing through the shallow water and wave crests, strongest looking into the sun
    float facing = pow(max(dot(normalize(I.xz), normalize(uSunDir.xz + 1e-4)), 0.0), 3.0);
    float crestThin = clamp(0.65 + dot(g, normalize(uSunDir.xz + 1e-4)) * 6.0, 0.0, 1.4);
    col += uSssSun * vec3(0.03, 0.5, 0.38) * exp(-dep * 0.75) * (0.12 + 0.6 * facing) * crestThin * (1.0 - F);

    // soft white shoreline waves: swash at the water line + a few rolling crests
    float dSea = -vW.x - ${(-SHORE_X).toFixed(1)};
    float sw = 0.5 + 0.5 * sin(t * 0.8 + vW.z * 0.012 + 1.3 * sin(vW.z * 0.031));
    float swashD = 0.03 + 0.14 * sw;
    float nz = vnoise(vW.xz * 0.9 + vec2(t * 0.15, 0.0));
    float foamNear = (1.0 - smoothstep(0.0, swashD + 0.05, dep)) * (0.55 + 0.45 * nz);
    float foamLine = exp(-pow((dep - swashD) / 0.018, 2.0));
    float fr = fract(dSea / 16.0 + t * 0.07 + 0.12 * sin(vW.z * 0.02 + t * 0.3));
    float crest = smoothstep(0.0, 0.05, fr) * (1.0 - smoothstep(0.05, 0.28, fr));
    float maskB = smoothstep(1.0, 5.0, dSea) * (1.0 - smoothstep(30.0, 58.0, dSea));
    float foamB = crest * maskB * smoothstep(0.35, 0.7, vnoise(vW.xz * 0.35 + vec2(t * 0.1, 3.0))) * 0.75;
    float foam = clamp(foamNear * 0.9 + foamLine * 0.8 + foamB, 0.0, 1.0);
    vec3 foamCol = mix(vec3(0.30, 0.34, 0.46), vec3(1.0), uLight) ;
    foamCol = mix(foamCol, foamCol * (uSunCol * 0.6 + 0.55), 0.35);
    col = mix(col, foamCol, foam);

    float alpha = mix(0.22, 0.97, 1.0 - exp(-dep * 2.0));
    alpha = max(alpha, F * 0.9);
    alpha = clamp(max(alpha, foam * 0.95), 0.0, 1.0);
    gl_FragColor = vec4(col, alpha);
  }`;

/* ------------------------------------------------------------------ build the whole beach */
export function buildBeach(root: THREE.Group, obstacles: BeachObstacle[], cave?: Cave): Beach {
  const rng: Rng = mulberry32(88123);
  const group = new THREE.Group();
  root.add(group);

  /* ---- sand + sea floor (one strip, shaped by sandH so the drivable height matches exactly) */
  {
    const ds = [BEACH_X0 - 4, 470, 520, 560];
    for (let d = 564; d <= 640; d += 4) ds.push(d);
    ds.push(680, 760, 900, 1200, 1800, 2600);
    const ZE = 2600;
    const pos: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
    const c = new THREE.Color();
    const sm = (a: number, b: number, x: number) => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
    ds.forEach((d, i) => {
      const x = -d, h = sandH(x);
      const wet = 1 - 0.38 * sm(0, -0.5, h) - 0.25 * sm(-0.5, -2.0, h);
      c.setScalar(wet);
      for (const z of [-ZE, ZE]) {
        pos.push(x, h, z);
        uv.push(x / 6, z / 6);
        col.push(c.r, c.g, c.b);
      }
      if (i > 0) { const a = (i - 1) * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const tex = sandTexture();
    const mat = new THREE.MeshStandardMaterial({ color: SAND, map: tex, bumpMap: tex, bumpScale: 0.03, vertexColors: true, roughness: 1, metalness: 0 });
    if (cave) {
      // Bonnie's Puh: cut the open part of the cave ramp out of the sand (mask texture, see cave.ts)
      const { tex, rect } = cave.hole;
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uHole = { value: tex };
        sh.uniforms.uHoleRect = { value: new THREE.Vector4(rect[0], rect[1], rect[2], rect[3]) };
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec2 vCaveXZ;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCaveXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying vec2 vCaveXZ; uniform sampler2D uHole; uniform vec4 uHoleRect;')
          .replace('void main() {', `void main() {
            vec2 huv = (vCaveXZ - uHoleRect.xy) / uHoleRect.zw;
            if (huv.x > 0.0 && huv.y > 0.0 && huv.x < 1.0 && huv.y < 1.0 && (texture2D(uHole, huv).r - 0.5) * 8.0 > 0.05) discard;`);
      };
    }
    applySSS(mat, SAND_SSS); // after the cave-hole patch, which it chains
    const sand = new THREE.Mesh(g, mat);
    sand.receiveShadow = true;
    group.add(sand);
  }

  /* ---- ocean */
  const wu = {
    uTime: { value: 0 },
    uDeep: { value: new THREE.Color('#0077b6') }, uShallow: { value: new THREE.Color('#34c6d2') },
    uTop: { value: new THREE.Color() }, uHor: { value: new THREE.Color() },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color() }, uSunGlow: { value: 0 }, uSunVis: { value: 1 },
    uMoonDir: { value: new THREE.Vector3(0, 1, 0) }, uMoonI: { value: 0 }, uLight: { value: 1 },
    uSssSun: sssUniforms.uSssSun,
  };
  const waterMat = new THREE.ShaderMaterial({
    uniforms: wu, vertexShader: WATER_VS, fragmentShader: WATER_FS, transparent: true, depthWrite: false, fog: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  });
  const X0 = 585, X1 = 2600, ZE = 2600;
  const water = new THREE.Mesh(new THREE.PlaneGeometry(X1 - X0, ZE * 2), waterMat);
  water.rotation.x = -Math.PI / 2;
  water.position.set(-(X0 + X1) / 2, WATER_Y, 0);
  water.renderOrder = 1;
  group.add(water);
  const dayDeep = new THREE.Color('#0077b6'), nightDeep = new THREE.Color('#020a22');
  const dayShallow = new THREE.Color('#34c6d2'), nightShallow = new THREE.Color('#06193a');

  /* ---- placement helpers */
  const placed: { x: number; z: number; r: number }[] = [];
  const clearOfAvenues = (x: number, z: number) => {
    // keep the mouths of the five east-west avenues, and the pier approach, free of props
    if (x > -480) for (let j = 0; j < NODES; j++) if (Math.abs(z - nodeZ(j)) < 22) return false;
    if (x > -500 && Math.abs(z) < 16) return false;
    if (x < -470 && x > -800 && Math.abs(z) < 11) return false;
    return true;
  };
  const free = (x: number, z: number, r: number) => {
    if (!clearOfAvenues(x, z) || Math.abs(z) > BEACH_HZ - 12) return false;
    for (const p of placed) if (Math.hypot(p.x - x, p.z - z) < p.r + r) return false;
    placed.push({ x, z, r });
    return true;
  };
  const circle = (x: number, z: number, r: number) => {
    obstacles.push({ minx: x - r, maxx: x + r, minz: z - r, maxz: z + r, sd: (px, pz) => Math.hypot(px - x, pz - z) - r });
  };
  const box = (cx: number, cz: number, hx: number, hz: number) => {
    obstacles.push({ minx: cx - hx, maxx: cx + hx, minz: cz - hz, maxz: cz + hz, sd: (px, pz) => sdRoundBox(px, pz, cx, cz, hx, hz, 0) });
  };

  /* the connector highway to the suspension bridge crosses the sand at z = CONN_Z: keep its corridor free of props */
  const nearConn = (x: number, z: number) => x < -412 && x > -640 && Math.abs(z - CONN_Z) < 22;

  /* ---- palm trees */
  const palmSpots: { x: number; z: number; s: number; yaw: number }[] = [];
  const tryPalm = (x: number, z: number, minGap = 9) => {
    if (!free(x, z, minGap)) return;
    palmSpots.push({ x, z, s: rr(rng, 0.8, 1.25), yaw: rng() * Math.PI * 2 });
  };
  // a loose boulevard of palms just beyond the sidewalk...
  for (let z = -BEACH_HZ + 30; z < BEACH_HZ - 20; z += rr(rng, 26, 44)) tryPalm(-(BEACH_X0 + rr(rng, 7, 15)), z + rr(rng, -6, 6), 14);
  // ...and clumps scattered over the open sand
  for (let k = 0; k < 26; k++) {
    const cx = -rr(rng, 450, 575), cz = rr(rng, -BEACH_HZ + 40, BEACH_HZ - 40);
    const n = 1 + Math.floor(rng() * 3);
    for (let m = 0; m < n; m++) tryPalm(cx + rr(rng, -9, 9), cz + rr(rng, -9, 9), 7);
  }
  {
    const { trunk, fronds } = palmTemplates();
    const trunkMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
    const frondMat = applySSS(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide }), LEAF_SSS);
    // (palms that would stand on Bonnie's Puh are dropped; the random sequence is untouched so the rest of the beach is identical)
    for (let i = palmSpots.length - 1; i >= 0; i--) if ((cave && cave.nearSite(palmSpots[i].x, palmSpots[i].z)) || nearConn(palmSpots[i].x, palmSpots[i].z)) palmSpots.splice(i, 1);
    const it = new THREE.InstancedMesh(trunk, trunkMat, palmSpots.length);
    const ifr = new THREE.InstancedMesh(fronds, frondMat, palmSpots.length);
    palmSpots.forEach((p, i) => {
      const m = M4(p.x, 0, p.z, p.yaw, p.s);
      it.setMatrixAt(i, m);
      ifr.setMatrixAt(i, m);
      circle(p.x, p.z, 0.5 * p.s);
    });
    for (const m of [it, ifr]) { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; m.instanceMatrix.needsUpdate = true; group.add(m); }
  }

  /* ---- beach umbrellas, lounge chairs and towels (merged, vertex-coloured) */
  const props: THREE.BufferGeometry[] = [];
  const umbrellaSpots: { x: number; z: number; c: string }[] = [];
  const ACCENTS = ['#ef4444', '#06b6d4', '#f59e0b', '#ec4899', '#22c55e', '#3b82f6', '#f97316'];
  const WHITE = new THREE.Color('#f8fafc');
  const addUmbrella = (x: number, z: number, accent: string) => {
    const ac = new THREE.Color(accent);
    const tilt = rr(rng, -0.12, 0.12);
    const place = new THREE.Matrix4().compose(
      new THREE.Vector3(x, 0, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt, rng() * 6.28, rr(rng, -0.1, 0.1))), new THREE.Vector3(1, 1, 1),
    );
    if (cave?.nearSite(x, z) || nearConn(x, z)) return;
    const pole = paint(new THREE.CylinderGeometry(0.035, 0.045, 2.4, 6), solid('#e5e7eb'));
    pole.translate(0, 1.2, 0);
    const canopy = paint(new THREE.ConeGeometry(1.3, 0.5, 12, 1, true), (t) => (t % 2 ? WHITE : ac));
    canopy.translate(0, 2.2 + 0.25, 0);
    const knob = paint(new THREE.SphereGeometry(0.06, 6, 4), solid('#e5e7eb'));
    knob.translate(0, 2.74, 0);
    for (const g of [pole, canopy, knob]) { g.applyMatrix4(place); props.push(g); }
    umbrellaSpots.push({ x, z, c: accent });
    circle(x, z, 0.32);
  };
  const addChair = (x: number, z: number, yaw: number, accent: string) => {
    if (cave?.nearSite(x, z) || nearConn(x, z)) return;
    const ac = new THREE.Color(accent);
    const place = M4(x, 0, z, yaw);
    const parts: THREE.BufferGeometry[] = [];
    const seat = new THREE.BoxGeometry(0.62, 0.08, 1.0); seat.translate(0, 0.3, -0.1);
    parts.push(paint(seat, (t) => (Math.floor(t / 2) % 2 ? WHITE : ac)));
    const back = new THREE.BoxGeometry(0.62, 0.07, 0.9);
    back.translate(0, 0, 0.45); back.rotateX(-0.95); back.translate(0, 0.32, 0.4);
    parts.push(paint(back, (t) => (Math.floor(t / 2) % 2 ? WHITE : ac)));
    for (const lx of [-0.27, 0.27]) for (const lz of [-0.5, 0.3]) {
      const leg = new THREE.BoxGeometry(0.05, 0.3, 0.05); leg.translate(lx, 0.15, lz);
      parts.push(paint(leg, solid('#f1f5f9')));
    }
    for (const g of parts) { g.applyMatrix4(place); props.push(g); }
    box(x, z, 0.4, 0.4);
  };
  const addTowel = (x: number, z: number, yaw: number, accent: string) => {
    if (cave?.nearSite(x, z) || nearConn(x, z)) return;
    const ac = new THREE.Color(accent);
    const g = new THREE.BoxGeometry(0.85, 0.03, 1.8); g.translate(0, 0.015, 0);
    const p = paint(g, (t) => (Math.floor(t / 2) % 2 ? WHITE : ac));
    p.applyMatrix4(M4(x, 0, z, yaw));
    props.push(p);
  };
  for (let k = 0; k < 11; k++) {
    const cx = -rr(rng, 440, 565), cz = rr(rng, -BEACH_HZ + 50, BEACH_HZ - 50);
    if (!free(cx, cz, 7)) continue;
    const accent = ACCENTS[k % ACCENTS.length];
    const facing = Math.PI / 2 + rr(rng, -0.2, 0.2); // loungers look out to sea (west)
    addUmbrella(cx, cz, accent);
    const n = 2 + Math.floor(rng() * 2);
    for (let m = 0; m < n; m++) {
      const a = Math.PI * (0.55 + m * 0.5) + rr(rng, -0.12, 0.12);
      addChair(cx + Math.cos(a) * 1.7 * 1.0 - 0.7, cz + Math.sin(a) * 1.6, facing, accent);
    }
    if (rng() < 0.7) addTowel(cx + rr(rng, 2.6, 3.6), cz + rr(rng, -2, 2), rr(rng, 0, Math.PI), ACCENTS[(k + 3) % ACCENTS.length]);
    if (rng() < 0.45) addUmbrella(cx + rr(rng, 5, 7), cz + rr(rng, -3, 3), ACCENTS[(k + 2) % ACCENTS.length]);
  }
  {
    const merged = mergeGeometries(props, false);
    props.forEach((g) => g.dispose());
    if (merged) {
      const mesh = new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide }));
      mesh.castShadow = true; mesh.receiveShadow = true;
      group.add(mesh);
    }
  }

  /* ---- wooden pier (deck is driveable / walkable; rails are solid) */
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 0.95 });
  const darkWood = new THREE.MeshStandardMaterial({ color: 0x4a3322, roughness: 1 });
  const lampMat = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xffc46b, emissiveIntensity: 0.1 });
  const len = PIER.deck0 - PIER.end; // negative
  const deckLen = Math.abs(len), deckCx = (PIER.deck0 + PIER.end) / 2;
  const deckMats = (rx: number, ry: number) => {
    const top = new THREE.MeshStandardMaterial({ map: plankTexture(rx, ry), roughness: 0.92 });
    return [woodMat, woodMat, top, woodMat, woodMat, woodMat];
  };
  const T = 0.22; // deck thickness
  const mkDeck = (w: number, d: number, cx: number, cz: number, rx: number, ry: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, T, d), deckMats(rx, ry));
    m.position.set(cx, PIER.y - T / 2, cz);
    m.castShadow = true; m.receiveShadow = true;
    group.add(m);
    return m;
  };
  mkDeck(deckLen, PIER.hw * 2, deckCx, 0, deckLen / 2.4, 1);
  mkDeck(Math.abs(PIER.end - PIER.headEnd), PIER.headHw * 2, (PIER.end + PIER.headEnd) / 2, 0, Math.abs(PIER.end - PIER.headEnd) / 2.4, 1);
  {
    // entry ramp (top surface rises from sand level at ramp0 to deck level at deck0)
    const rl = PIER.ramp0 - PIER.deck0, ang = Math.atan2(PIER.y, rl), rlen = Math.hypot(rl, PIER.y);
    const m = new THREE.Mesh(new THREE.BoxGeometry(rlen, T, PIER.hw * 2), deckMats(rlen / 2.4, 1));
    m.rotation.z = -ang;
    m.position.set((PIER.ramp0 + PIER.deck0) / 2, PIER.y / 2 - (T / 2) * Math.cos(ang), 0);
    m.castShadow = true; m.receiveShadow = true;
    group.add(m);
  }
  const wood: THREE.BufferGeometry[] = [], posts: THREE.BufferGeometry[] = [], lamps: THREE.BufferGeometry[] = [];
  const bx = (w: number, h: number, d: number, x: number, y: number, z: number) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return g; };
  const RH = 1.05; // rail height above deck
  // piles
  const pile = (x: number, z: number) => { const g = new THREE.CylinderGeometry(0.22, 0.26, 5.2, 8); g.translate(x, PIER.y - 0.2 - 2.6, z); posts.push(g); };
  for (let x = PIER.deck0 - 2; x > PIER.end - 1; x -= 6) for (const s of [-1, 1]) pile(x, s * (PIER.hw - 0.5));
  for (let x = PIER.end - 3; x >= PIER.headEnd + 2; x -= 6) for (const z of [-PIER.headHw + 0.6, -3, 3, PIER.headHw - 0.6]) pile(x, z);
  // cross beams under the deck
  for (let x = PIER.deck0 - 2; x > PIER.end - 1; x -= 6) wood.push(bx(0.3, 0.3, PIER.hw * 2 + 0.2, x, PIER.y - T - 0.15, 0));
  // railings: posts + two rails
  const railRun = (x0: number, x1: number, z: number) => {
    const a = Math.min(x0, x1), b = Math.max(x0, x1), L = b - a;
    wood.push(bx(L, 0.09, 0.12, (a + b) / 2, PIER.y + RH, z), bx(L, 0.07, 0.08, (a + b) / 2, PIER.y + RH * 0.55, z));
    for (let x = a; x <= b + 0.01; x += 3) posts.push(bx(0.14, RH, 0.14, x, PIER.y + RH / 2, z));
  };
  const railRunZ = (z0: number, z1: number, x: number) => {
    const a = Math.min(z0, z1), b = Math.max(z0, z1), L = b - a;
    wood.push(bx(0.12, 0.09, L, x, PIER.y + RH, (a + b) / 2), bx(0.08, 0.07, L, x, PIER.y + RH * 0.55, (a + b) / 2));
    for (let z = a; z <= b + 0.01; z += 3) posts.push(bx(0.14, RH, 0.14, x, PIER.y + RH / 2, z));
  };
  const railX0 = PIER.deck0 - 4;
  for (const s of [-1, 1]) {
    railRun(railX0, PIER.end, s * (PIER.hw - 0.2));
    railRun(PIER.end, PIER.headEnd + 0.2, s * (PIER.headHw - 0.2));
    railRunZ(s * (PIER.hw - 0.2), s * (PIER.headHw - 0.2), PIER.end);
    // solid rails (cars and people bump into them)
    box((railX0 + PIER.end) / 2, s * (PIER.hw - 0.2), Math.abs(railX0 - PIER.end) / 2, 0.14);
    box((PIER.end + PIER.headEnd) / 2, s * (PIER.headHw - 0.2), Math.abs(PIER.end - PIER.headEnd) / 2, 0.14);
    box(PIER.end, s * ((PIER.hw + PIER.headHw) / 2 - 0.2), 0.14, (PIER.headHw - PIER.hw) / 2);
  }
  railRunZ(-PIER.headHw + 0.2, PIER.headHw - 0.2, PIER.headEnd + 0.2);
  box(PIER.headEnd + 0.2, 0, 0.14, PIER.headHw);
  // lamp posts
  const lampXs: number[] = [];
  for (let x = PIER.deck0 - 30; x > PIER.end; x -= 48) lampXs.push(x);
  for (const x of lampXs) for (const s of [-1, 1]) {
    posts.push(bx(0.1, 3.2, 0.1, x, PIER.y + 1.6, s * (PIER.hw - 0.2)));
    const g = new THREE.SphereGeometry(0.24, 10, 8); g.translate(x, PIER.y + 3.3, s * (PIER.hw - 0.2)); lamps.push(g);
  }
  for (const z of [-PIER.headHw + 0.6, PIER.headHw - 0.6]) {
    posts.push(bx(0.1, 3.4, 0.1, PIER.headEnd + 1, PIER.y + 1.7, z));
    const g = new THREE.SphereGeometry(0.26, 10, 8); g.translate(PIER.headEnd + 1, PIER.y + 3.5, z); lamps.push(g);
  }
  // a couple of benches on the T-head
  for (const z of [-5.2, 5.2]) wood.push(bx(0.5, 0.08, 2.4, PIER.headEnd + 2.2, PIER.y + 0.5, z), bx(0.08, 0.5, 2.4, PIER.headEnd + 2.45, PIER.y + 0.75, z));
  const addMerged = (geos: THREE.BufferGeometry[], mat: THREE.Material, cast = true) => {
    const g = mergeGeometries(geos, false);
    geos.forEach((x) => x.dispose());
    if (!g) return;
    const m = new THREE.Mesh(g, mat);
    m.castShadow = cast; m.receiveShadow = true;
    group.add(m);
  };
  addMerged(wood, woodMat);
  addMerged(posts, darkWood);
  addMerged(lamps, lampMat, false);

  /* ---- per-frame: ocean colours / sun + moon reflections, pier lamps */
  const update = (t: number, env: BeachEnv) => {
    wu.uTime.value = t;
    wu.uDeep.value.copy(nightDeep).lerp(dayDeep, env.light);
    wu.uShallow.value.copy(nightShallow).lerp(dayShallow, env.light);
    wu.uTop.value.copy(env.top);
    wu.uHor.value.copy(env.hor);
    wu.uSunDir.value.copy(env.sunDir);
    wu.uSunCol.value.copy(env.sunCol);
    wu.uSunGlow.value = env.sunGlow;
    wu.uSunVis.value = env.sunVis;
    wu.uMoonDir.value.copy(env.moonDir);
    wu.uMoonI.value = env.moonI;
    wu.uLight.value = env.light;
    lampMat.emissiveIntensity = env.lamp * 4 + 0.1;
  };

  void RING_IN;
  return {
    update,
    map: {
      palms: palmSpots.map((p) => [p.x, p.z] as [number, number]),
      umbrellas: umbrellaSpots,
      sandX0: -BEACH_X0, shoreX: SHORE_X,
      pier: { x0: PIER.ramp0, x1: PIER.end, hw: PIER.hw, headX0: PIER.end, headX1: PIER.headEnd, headHw: PIER.headHw },
    },
  };
}
