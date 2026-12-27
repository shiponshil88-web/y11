import { sssUniforms } from './sss';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { terrainH } from './route';
import { RIVERS, BRIDGES, deckHeight, bridgeRailSegs, type Bridge } from './rivers';
import { makeCanvas, mulberry32 } from './math';
import type { Capsule } from './colliders';

/**
 * Render side of the mountain rivers: translucent flowing water (scrolling normal ripples, Fresnel sky reflection, turquoise-amber tint,
 * rapids + shore foam), smooth river stones with white foam rings, and 3 rustic timber bridges (pilings, bumped plank decks, railings).
 * No dynamic lights anywhere: lanterns are emissive meshes only.
 */
export interface RiverEnv {
  top: THREE.Color; hor: THREE.Color; sunDir: THREE.Vector3; sunCol: THREE.Color; sunGlow: number; sunVis: number; light: number;
}
export interface RiverRig {
  update: (t: number, env: RiverEnv | undefined, lamp: number) => void;
  colliders: Capsule[];
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/* ------------------------------------------------------------------ textures */
function plankTex(): THREE.CanvasTexture {
  const W = 512, H = 512, c = makeCanvas(W, H), g = c.getContext('2d')!, r = mulberry32(8812);
  const rows = 8, ph = H / rows;
  for (let i = 0; i < rows; i++) {
    const y0 = i * ph, tone = 0.78 + r() * 0.34;
    g.fillStyle = `rgb(${Math.round(138 * tone)},${Math.round(104 * tone)},${Math.round(68 * tone)})`;
    g.fillRect(0, y0, W, ph);
    for (let k = 0; k < 70; k++) { // grain
      const gy = y0 + 2 + r() * (ph - 4), l = 40 + r() * 220, gx = r() * W, a = 0.05 + r() * 0.16;
      g.strokeStyle = r() < 0.5 ? `rgba(40,26,14,${a})` : `rgba(210,170,120,${a * 0.8})`; g.lineWidth = 0.6 + r() * 0.9;
      g.beginPath(); g.moveTo(gx, gy); g.lineTo(gx + l, gy + (r() - 0.5) * 2); g.stroke();
    }
    for (let k = 0; k < 2; k++) if (r() < 0.8) { // knots
      const kx = r() * W, ky = y0 + ph * (0.3 + r() * 0.4);
      g.fillStyle = 'rgba(46,28,14,0.7)'; g.beginPath(); g.ellipse(kx, ky, 4 + r() * 4, 2.2 + r() * 2, 0, 0, 6.3); g.fill();
      g.strokeStyle = 'rgba(60,38,20,0.45)'; g.lineWidth = 1.2; g.beginPath(); g.ellipse(kx, ky, 9 + r() * 5, 4.5 + r() * 3, 0, 0, 6.3); g.stroke();
    }
    g.fillStyle = 'rgba(14,8,4,0.92)'; g.fillRect(0, y0, W, 2.6); // the gap between boards
    g.fillStyle = 'rgba(255,230,190,0.16)'; g.fillRect(0, y0 + 2.6, W, 1.2);
    g.fillStyle = 'rgba(34,24,16,0.85)'; // nail heads
    for (const nx of [14, W - 14]) for (const ny of [y0 + ph * 0.3, y0 + ph * 0.7]) { g.beginPath(); g.arc(nx, ny, 2.1, 0, 6.3); g.fill(); }
  }
  // weathering: lichen / damp patches
  for (let k = 0; k < 40; k++) { g.fillStyle = `rgba(${r() < 0.5 ? '70,86,50' : '40,30,22'},${0.06 + r() * 0.1})`; g.beginPath(); g.arc(r() * W, r() * H, 10 + r() * 36, 0, 6.3); g.fill(); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function logTex(): THREE.CanvasTexture {
  const S = 256, c = makeCanvas(S, S), g = c.getContext('2d')!, r = mulberry32(3301);
  g.fillStyle = '#7d6244'; g.fillRect(0, 0, S, S);
  for (let k = 0; k < 340; k++) {
    const x = r() * S, w = 1 + r() * 5, a = 0.08 + r() * 0.3;
    g.fillStyle = r() < 0.55 ? `rgba(34,22,12,${a})` : `rgba(190,150,104,${a * 0.7})`;
    g.fillRect(x, 0, w, S);
  }
  for (let k = 0; k < 90; k++) { g.strokeStyle = `rgba(30,20,12,${0.1 + r() * 0.25})`; g.lineWidth = 1 + r() * 2; const x = r() * S, y = r() * S; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - 0.5) * 8, y + 8 + r() * 40); g.stroke(); }
  for (let k = 0; k < 30; k++) { g.fillStyle = `rgba(62,84,44,${0.1 + r() * 0.16})`; g.beginPath(); g.ellipse(r() * S, r() * S, 4 + r() * 14, 8 + r() * 24, 0, 0, 6.3); g.fill(); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function foamTex(): THREE.CanvasTexture {
  const S = 128, c = makeCanvas(S, S), g = c.getContext('2d')!, r = mulberry32(55);
  const gr = g.createRadialGradient(S / 2, S / 2, S * 0.1, S / 2, S / 2, S / 2);
  gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.4, 'rgba(255,255,255,0.85)'); gr.addColorStop(0.62, 'rgba(255,255,255,0.4)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, S, S);
  for (let k = 0; k < 220; k++) { g.fillStyle = `rgba(255,255,255,${r() * 0.5})`; const a = r() * 6.28, rr = S * (0.22 + r() * 0.24); g.beginPath(); g.arc(S / 2 + Math.cos(a) * rr, S / 2 + Math.sin(a) * rr, 1 + r() * 3, 0, 6.3); g.fill(); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* ------------------------------------------------------------------ flowing water */
const WATER_VS = /* glsl */ `
  attribute float aEdge; attribute float aDepth; attribute float aSlope; attribute vec2 aDir;
  varying vec3 vW; varying float vEdge; varying float vDepth; varying float vSlope; varying vec2 vDir;
  #include <fog_pars_vertex>
  void main(){
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vW = wp.xyz; vEdge = aEdge; vDepth = aDepth; vSlope = aSlope; vDir = aDir;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;
const WATER_FS = /* glsl */ `
  uniform float uTime; uniform vec3 uTop; uniform vec3 uHor; uniform vec3 uSunDir; uniform vec3 uSunCol;
  uniform float uSunGlow; uniform float uSunVis; uniform float uLight;
  uniform vec3 uSssSun;
  varying vec3 vW; varying float vEdge; varying float vDepth; varying float vSlope; varying vec2 vDir;
  #include <fog_pars_fragment>
  float hh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hh(i), hh(i + vec2(1.0, 0.0)), f.x), mix(hh(i + vec2(0.0, 1.0)), hh(i + vec2(1.0, 1.0)), f.x), f.y); }
  // scrolling ripple height: three octaves that slide DOWNSTREAM at different speeds (UV scrolling)
  float ripple(vec2 p, vec2 fl, float t){
    return 0.50 * vn(p * 1.25 - fl * t * 1.10)
         + 0.32 * vn(p * 2.85 - fl * t * 1.75 + 5.3)
         + 0.18 * vn(p * 6.20 - fl * t * 2.60 + 11.7);
  }
  vec3 skyCol(vec3 d){
    float h = clamp(d.y, 0.0, 1.0);
    vec3 c = mix(uHor, uTop, pow(h, 0.55));
    c = mix(c, uHor, exp(-h * 14.0) * 0.5);
    float s = max(dot(d, normalize(uSunDir)), 0.0);
    c += uSunCol * (pow(s, 5.0) * 0.28 + pow(s, 40.0) * 0.5) * uSunGlow;
    return c;
  }
  void main(){
    vec3 V = vW - cameraPosition;
    float dist = length(V);
    vec3 I = V / dist;
    vec2 fl = normalize(vDir + 1e-4) * (1.0 - 0.45 * vEdge) * (1.0 + vSlope * 6.0);
    float t = uTime;
    vec2 p = vW.xz;
    float e = 0.06;
    float h0 = ripple(p, fl, t), hx = ripple(p + vec2(e, 0.0), fl, t), hz = ripple(p + vec2(0.0, e), fl, t);
    vec2 g = vec2(hx - h0, hz - h0) / e * (0.16 + vSlope * 0.9) / (1.0 + dist * 0.012);
    vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
    float cosT = max(dot(n, -I), 0.0);
    float F = 0.03 + 0.97 * pow(1.0 - cosT, 5.0);
    vec3 r = reflect(I, n);
    r.y = abs(r.y);

    // shallow turquoise over amber (tannin-stained gravel), deepening to dark teal
    vec3 amber = vec3(0.60, 0.43, 0.16), turq = vec3(0.12, 0.62, 0.60), deepc = vec3(0.03, 0.2, 0.26);
    vec3 body = mix(amber, turq, smoothstep(0.03, 0.42, vDepth));
    body = mix(body, deepc, smoothstep(0.5, 1.25, vDepth));
    body *= 0.22 + 0.78 * uLight;
    vec3 col = mix(body, skyCol(r), clamp(F * 0.95 + 0.05, 0.0, 1.0));
    float sd = max(dot(r, normalize(uSunDir)), 0.0);
    col += uSunCol * (pow(sd, 600.0) * 12.0 + pow(sd, 90.0) * 0.7 + pow(sd, 12.0) * 0.08 * uSunGlow) * uSunVis;

    // subsurface scattering: emerald glow through the shallows along the banks, strongest looking into the sun
    float facing = pow(max(dot(normalize(I.xz), normalize(uSunDir.xz + 1e-4)), 0.0), 3.0);
    float shallow = max(exp(-vDepth * 1.8), smoothstep(0.4, 0.95, vEdge));
    col += uSssSun * vec3(0.04, 0.46, 0.27) * shallow * (0.16 + 0.6 * facing) * (1.0 - F);

    // foam: churned white water on the rapids + a lacy fringe along the banks
    float fn = vn(p * 3.1 - fl * t * 1.6) * 0.6 + vn(p * 7.3 - fl * t * 2.3 + 4.0) * 0.4;
    float rapids = smoothstep(0.045, 0.2, vSlope) * smoothstep(0.32, 0.68, fn);
    float shore = smoothstep(0.6, 0.9, vEdge) * smoothstep(0.38, 0.62, fn) * 0.85;
    float foam = clamp(rapids + shore, 0.0, 1.0);
    vec3 foamCol = mix(vec3(0.32, 0.36, 0.46), vec3(0.97, 0.98, 1.0), uLight);
    col = mix(col, foamCol, foam);

    float alpha = mix(0.34, 0.9, 1.0 - exp(-vDepth * 2.6));
    alpha = max(alpha, F * 0.85);
    alpha = max(alpha, foam * 0.92);
    alpha *= 1.0 - smoothstep(0.82, 1.0, vEdge);
    gl_FragColor = vec4(col, alpha);
    #include <fog_fragment>
  }`;

function waterGeometry(): THREE.BufferGeometry {
  const COLS = 9, EXTRA = 1.5;
  const pos: number[] = [], edge: number[] = [], depth: number[] = [], slope: number[] = [], dir: number[] = [], idx: number[] = [];
  let base = 0;
  for (const rv of RIVERS) {
    rv.pts.forEach((p, i) => {
      for (let c = 0; c < COLS; c++) {
        const u = (c / (COLS - 1)) * 2 - 1, w = p.hw + EXTRA, lat = u * w;
        const x = p.x + p.nx * lat, z = p.z + p.nz * lat;
        pos.push(x, p.y, z);
        edge.push(Math.min(1, Math.abs(u) * (w / (p.hw + 0.6))));
        depth.push(Math.max(0, Math.min(2.2, p.y - terrainH(x, z))));
        slope.push(p.slope);
        dir.push(p.tx, p.tz);
      }
      if (i > 0) for (let c = 0; c < COLS - 1; c++) {
        const a = base + (i - 1) * COLS + c, b = a + 1, d = base + i * COLS + c, e = d + 1;
        idx.push(a, b, d, b, e, d); // counter-clockwise seen from above (the lateral axis points +n, flow along +t: n x t = +y)
      }
    });
    base += rv.pts.length * COLS;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aEdge', new THREE.Float32BufferAttribute(edge, 1));
  g.setAttribute('aDepth', new THREE.Float32BufferAttribute(depth, 1));
  g.setAttribute('aSlope', new THREE.Float32BufferAttribute(slope, 1));
  g.setAttribute('aDir', new THREE.Float32BufferAttribute(dir, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

/* ------------------------------------------------------------------ timber helpers */
const AX = new THREE.Vector3(0, 0, 1);
/** a rectangular timber from a to b (w x h cross-section) */
function beam(ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, h: number): THREE.BufferGeometry {
  const dx = bx - ax, dy = by - ay, dz = bz - az, len = Math.hypot(dx, dy, dz);
  const g = new THREE.BoxGeometry(w, h, len);
  const q = new THREE.Quaternion().setFromUnitVectors(AX, new THREE.Vector3(dx / len, dy / len, dz / len));
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), q, new THREE.Vector3(1, 1, 1)));
  return g;
}
const post = (x: number, y0: number, y1: number, z: number, r0: number, r1: number) => {
  const g = new THREE.CylinderGeometry(r1, r0, y1 - y0, 8, 1);
  g.translate(x, (y0 + y1) / 2, z);
  return g;
};

function bridgeGeometry(b: Bridge) {
  const deckG: THREE.BufferGeometry[] = [], timber: THREE.BufferGeometry[] = [], lamps: THREE.BufferGeometry[] = [];
  const W = (u: number, v: number) => ({ x: b.x + b.tx * u + b.nx * v, z: b.z + b.tz * u + b.nz * v });
  const T = 0.5; // deck thickness
  const total = b.Lh + b.ramp;
  // ---- planked deck: sloped strip following the approach ramps, + side fascias + underside
  {
    const us: number[] = [];
    const n = Math.ceil((total * 2) / 0.8);
    for (let i = 0; i <= n; i++) us.push(-total + (i / n) * total * 2);
    const surf = (v: number, dy: number) => us.map((u) => { const p = W(u, v); return [p.x, deckHeight(b, u) + dy, p.z, u, v] as const; });
    const addStrip = (A: (readonly number[])[], B: (readonly number[])[], flip: boolean, uvScaleU: number, uvScaleV: number) => {
      const pos: number[] = [], uv: number[] = [], idx: number[] = [];
      A.forEach((a, i) => {
        const c = B[i];
        pos.push(a[0], a[1], a[2], c[0], c[1], c[2]);
        uv.push(a[4] * uvScaleU, a[3] * uvScaleV, c[4] * uvScaleU, c[3] * uvScaleV);
        if (i > 0) { const k = (i - 1) * 2; if (flip) idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); else idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      deckG.push(g);
    };
    const pu = 1 / (b.hw * 2 > 9 ? 4.4 : 4.0), pv = 1 / 1.92;
    addStrip(surf(-b.hw, 0), surf(b.hw, 0), false, pu, pv); // top (planks across the road)
    addStrip(surf(-b.hw, -T), surf(b.hw, -T), true, pu, pv); // underside
    for (const side of [-1, 1]) addStrip(surf(side * b.hw, 0), surf(side * b.hw, -T), side < 0, 0.8, pv * 0.6); // fascias
  }
  // ---- stringers (3 for a trail, 5 for the wide highway deck)
  const nS = b.hw > 6 ? 5 : 3;
  const yA = deckHeight(b, -b.Lh), yB = deckHeight(b, b.Lh);
  for (let k = 0; k < nS; k++) {
    const v = ((k / (nS - 1)) * 2 - 1) * (b.hw - 0.45), A = W(-b.Lh, v), B = W(b.Lh, v);
    timber.push(beam(A.x, yA - T - 0.2, A.z, B.x, yB - T - 0.2, B.z, 0.32, 0.4));
  }
  // ---- pilings in rows + cap beams + X bracing
  const rows = Math.max(3, Math.round((b.Lh * 2) / 5.4) + 1);
  const pv = b.hw > 6 ? [-(b.hw - 0.9), 0, b.hw - 0.9] : [-(b.hw - 0.7), b.hw - 0.7];
  const rowPts: { u: number; yb: number[] }[] = [];
  for (let i = 0; i < rows; i++) {
    const u = -b.Lh + 0.9 + (i / (rows - 1)) * (b.Lh * 2 - 1.8), yd = lerp(yA, yB, (u + b.Lh) / (2 * b.Lh)) - T - 0.4;
    const yb: number[] = [];
    for (const v of pv) {
      const p = W(u, v), ground = terrainH(p.x, p.z) - 0.45;
      yb.push(ground);
      timber.push(post(p.x, ground, yd + 0.1, p.z, 0.34, 0.27));
    }
    const A = W(u, -(b.hw - 0.3)), B = W(u, b.hw - 0.3);
    timber.push(beam(A.x, yd + 0.2, A.z, B.x, yd + 0.2, B.z, 0.42, 0.34)); // cap beam across the deck
    rowPts.push({ u, yb });
  }
  for (let i = 0; i < rows - 1; i++) for (let k = 0; k < pv.length; k++) {
    const p0 = W(rowPts[i].u, pv[k]), p1 = W(rowPts[i + 1].u, pv[k]);
    const g0 = rowPts[i].yb[k], g1 = rowPts[i + 1].yb[k];
    const top0 = lerp(yA, yB, (rowPts[i].u + b.Lh) / (2 * b.Lh)) - T - 0.8, top1 = lerp(yA, yB, (rowPts[i + 1].u + b.Lh) / (2 * b.Lh)) - T - 0.8;
    const lo0 = Math.min(top0 - 0.2, g0 + 0.9), lo1 = Math.min(top1 - 0.2, g1 + 0.9);
    timber.push(beam(p0.x, lo0, p0.z, p1.x, top1, p1.z, 0.15, 0.2), beam(p0.x, top0, p0.z, p1.x, lo1, p1.z, 0.15, 0.2));
  }
  // ---- railings: posts, a top rail and a mid rail on both sides, big newel posts + lanterns at the four corners
  const nP = Math.max(4, Math.round((b.Lh * 2) / 1.6));
  for (const side of [-1, 1]) {
    const v = side * (b.hw - 0.14);
    for (let i = 0; i <= nP; i++) {
      const u = -b.Lh + (i / nP) * b.Lh * 2, p = W(u, v), y = lerp(yA, yB, i / nP);
      const end = i === 0 || i === nP;
      timber.push(new THREE.BoxGeometry(end ? 0.3 : 0.17, end ? 1.55 : 1.15, end ? 0.3 : 0.17).translate(p.x, y + (end ? 0.77 : 0.57), p.z));
      if (end) {
        timber.push(new THREE.BoxGeometry(0.4, 0.1, 0.4).translate(p.x, y + 1.58, p.z));
        lamps.push(new THREE.BoxGeometry(0.22, 0.26, 0.22).translate(p.x, y + 1.76, p.z));
      }
    }
    const A = W(-b.Lh, v), B = W(b.Lh, v);
    timber.push(beam(A.x, yA + 1.08, A.z, B.x, yB + 1.08, B.z, 0.16, 0.17), beam(A.x, yA + 0.58, A.z, B.x, yB + 0.58, B.z, 0.1, 0.12), beam(A.x, yA + 0.12, A.z, B.x, yB + 0.12, B.z, 0.09, 0.2)); // top, mid, kick board
  }
  // ---- heavy approach timbers at both ramp ends
  for (const s of [-1, 1]) {
    const u = s * (b.Lh + b.ramp * 0.55), A = W(u, -b.hw), B = W(u, b.hw), y = deckHeight(b, u);
    timber.push(beam(A.x, y - 0.1, A.z, B.x, y - 0.1, B.z, 0.34, 0.34));
  }
  return { deckG, timber, lamps };
}

/* ------------------------------------------------------------------ stones */
function stoneGeometry(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 2), p = g.attributes.position, r = mulberry32(41);
  const ph = [r() * 6, r() * 6, r() * 6];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 + 0.12 * Math.sin(x * 2.3 + ph[0]) * Math.sin(y * 2.1 + ph[1]) + 0.08 * Math.sin(z * 3.1 + ph[2] + x);
    p.setXYZ(i, x * k, y * k * 0.62, z * k * 0.9);
  }
  g.computeVertexNormals();
  return g;
}

/* ------------------------------------------------------------------ build */
export function buildRivers(root: THREE.Group): RiverRig {
  const grp = new THREE.Group();
  root.add(grp);
  const colliders: Capsule[] = [];

  /* ---- water */
  const U = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
    uTime: { value: 0 }, uTop: { value: new THREE.Color() }, uHor: { value: new THREE.Color() },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color() }, uSunGlow: { value: 0 }, uSunVis: { value: 1 }, uLight: { value: 1 },
  }]);
  U.uSssSun = sssUniforms.uSssSun; // shared (merge() would have cloned it)
  const waterMat = new THREE.ShaderMaterial({
    uniforms: U, vertexShader: WATER_VS, fragmentShader: WATER_FS, transparent: true, depthWrite: false, fog: true,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
  });
  const water = new THREE.Mesh(waterGeometry(), waterMat);
  water.renderOrder = 2; water.frustumCulled = false;
  grp.add(water);

  /* ---- river stones: smooth rounded stones in the stream bed and along the banks, white foam rings around the ones that break the surface */
  {
    const rng = mulberry32(60217);
    const st: { x: number; y: number; z: number; s: number; yaw: number; c: number; w: number }[] = [];
    const foam: { x: number; y: number; z: number; r: number; a: number }[] = [];
    for (const rv of RIVERS) {
      for (let i = 4; i < rv.pts.length - 3; i += 1) {
        const p = rv.pts[i];
        if (BRIDGES.some((b) => Math.hypot(b.x - p.x, b.z - p.z) < b.Lh + 3)) continue;
        for (let k = 0; k < 2; k++) {
          if (rng() > 0.34) continue;
          const lat = (rng() * 2 - 1) * (p.hw + 3.2) * (rng() < 0.6 ? 0.8 : 1);
          const x = p.x + p.nx * lat + p.tx * (rng() - 0.5) * 3, z = p.z + p.nz * lat + p.tz * (rng() - 0.5) * 3;
          const s = 0.2 + Math.pow(rng(), 2.4) * 0.9 + (Math.abs(lat) > p.hw ? 0.15 : 0);
          const y = terrainH(x, z) + s * 0.18;
          st.push({ x, y, z, s, yaw: rng() * 6.28, c: rng(), w: 0.8 + rng() * 0.5 });
          if (y + s * 0.5 > p.y - 0.02 && y - s * 0.3 < p.y && s > 0.3 && Math.abs(lat) < p.hw + 0.5) foam.push({ x, y: p.y + 0.035, z, r: s * 2.5 + 0.5, a: rng() });
          if (s > 0.8) colliders.push({ x0: x, z0: z, x1: x, z1: z, r: s * 0.78 }); // the big ones are solid
        }
      }
    }
    // pilings stand in the water too
    for (const b of BRIDGES) for (const side of [-1, 1]) for (let u = -b.Lh + 0.9; u <= b.Lh; u += 5.4) {
      const v = side * (b.hw - 0.7), x = b.x + b.tx * u + b.nx * v, z = b.z + b.tz * u + b.nz * v;
      if (terrainH(x, z) < b.wy - 0.05) foam.push({ x, y: b.wy + 0.035, z, r: 1.3, a: 0.5 });
    }
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0.02 });
    const im = new THREE.InstancedMesh(stoneGeometry(), mat, st.length);
    const M = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), pv = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
    st.forEach((s, i) => {
      q.setFromEuler(e.set((s.c - 0.5) * 0.4, s.yaw, (s.c * 7 % 1 - 0.5) * 0.4));
      im.setMatrixAt(i, M.compose(pv.set(s.x, s.y, s.z), q, sc.set(s.s * s.w, s.s, s.s * (1.5 - s.w * 0.5))));
      const v = 0.5 + s.c * 0.45;
      col.setRGB(v * (0.74 + 0.2 * (s.c * 3 % 1)), v * 0.7, v * (0.62 + 0.12 * (s.c * 5 % 1))); // smooth grey / tan / umber stones
      im.setColorAt(i, col);
    });
    im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.castShadow = false; im.receiveShadow = true; im.frustumCulled = false;
    grp.add(im);

    const fg = new THREE.PlaneGeometry(1, 1); fg.rotateX(-Math.PI / 2);
    const fm = new THREE.MeshBasicMaterial({ map: foamTex(), transparent: true, depthWrite: false, fog: true, opacity: 0.9, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -4 });
    const fi = new THREE.InstancedMesh(fg, fm, Math.max(1, foam.length));
    foam.forEach((f, i) => { q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), f.a * 6.28); fi.setMatrixAt(i, M.compose(pv.set(f.x, f.y, f.z), q, sc.set(f.r * 2, 1, f.r * 2))); });
    fi.count = foam.length; fi.instanceMatrix.needsUpdate = true; fi.frustumCulled = false; fi.renderOrder = 3;
    grp.add(fi);
    (grp.userData as { foamMat?: THREE.MeshBasicMaterial }).foamMat = fm;
  }

  /* ---- bridges */
  const deckTex = plankTex(), bark = logTex();
  const deckMat = new THREE.MeshStandardMaterial({ map: deckTex, bumpMap: deckTex, bumpScale: 1.6, roughness: 0.92, metalness: 0 });
  const timberMat = new THREE.MeshStandardMaterial({ map: bark, bumpMap: bark, bumpScale: 1.4, roughness: 0.95, metalness: 0, color: 0xcdb497 });
  const lampMat = new THREE.MeshStandardMaterial({ color: 0x2a1e12, emissive: 0xffb45a, emissiveIntensity: 0.05, roughness: 0.6 });
  const deckAll: THREE.BufferGeometry[] = [], timberAll: THREE.BufferGeometry[] = [], lampAll: THREE.BufferGeometry[] = [];
  for (const b of BRIDGES) { const g = bridgeGeometry(b); deckAll.push(...g.deckG); timberAll.push(...g.timber); lampAll.push(...g.lamps); }
  const addMesh = (geos: THREE.BufferGeometry[], mat: THREE.Material, shadow: boolean) => {
    const norm = geos.map((g) => { for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k); return g; });
    const merged = mergeGeometries(norm, false);
    if (!merged) return;
    const m = new THREE.Mesh(merged, mat);
    m.castShadow = shadow; m.receiveShadow = true; m.frustumCulled = false;
    grp.add(m);
  };
  addMesh(deckAll, deckMat, true);
  addMesh(timberAll, timberMat, true);
  addMesh(lampAll, lampMat, false);

  // railing collision (solid bridge sides)
  for (const s of bridgeRailSegs()) colliders.push(s);

  return {
    colliders,
    update(t, env, lamp) {
      U.uTime.value = t;
      if (env) {
        U.uTop.value.copy(env.top); U.uHor.value.copy(env.hor); U.uSunDir.value.copy(env.sunDir); U.uSunCol.value.copy(env.sunCol);
        U.uSunGlow.value = env.sunGlow; U.uSunVis.value = env.sunVis; U.uLight.value = env.light;
        const fm = (grp.userData as { foamMat?: THREE.MeshBasicMaterial }).foamMat;
        if (fm) fm.color.setScalar(0.3 + 0.7 * env.light);
      }
      lampMat.emissiveIntensity = 0.05 + lamp * 3.2;
    },
  };
}
