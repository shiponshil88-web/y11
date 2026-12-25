import * as THREE from 'three';
import { makeCanvas, mulberry32 } from './math';

/**
 * PROCEDURAL PBR FOREST-FLOOR TEXTURES (three tileable canvas textures: `map`, `normalMap`, `roughnessMap`).
 * Layers, painted back to front into an albedo, a height and a roughness canvas at the same time:
 *   damp mossy soil -> moss clumps -> gravel trail grit -> fallen pine needles -> flat rock plates -> rocky crevices
 * The height canvas is converted into the tangent-space normal map (Sobel, wrapped so the texture tiles seamlessly).
 */
const S = 512;

let cache: { albedo: THREE.CanvasTexture; normal: THREE.CanvasTexture; rough: THREE.CanvasTexture } | null = null;

export function makeGroundTextures() {
  if (cache) return cache;
  const rnd = mulberry32(5150);
  const cA = makeCanvas(S, S), cH = makeCanvas(S, S), cR = makeCanvas(S, S);
  const A = cA.getContext('2d')!, H = cH.getContext('2d')!, R = cR.getContext('2d')!;
  const gray = (v: number) => { const c = Math.round(Math.max(0, Math.min(255, v * 255))); return `rgb(${c},${c},${c})`; };
  A.fillStyle = '#cfcab6'; A.fillRect(0, 0, S, S);
  H.fillStyle = gray(0.45); H.fillRect(0, 0, S, S);
  R.fillStyle = gray(0.88); R.fillRect(0, 0, S, S);

  /** run `fn` at every wrapped copy that touches the canvas (seamless tiling) */
  const wrap = (x: number, y: number, r: number, fn: (x: number, y: number) => void) => {
    for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) {
      const px = x + dx, py = y + dy;
      if (px + r < 0 || px - r > S || py + r < 0 || py - r > S) continue;
      fn(px, py);
    }
  };
  const blob = (ctx: CanvasRenderingContext2D, x: number, y: number, r: number, rgb: string, alpha: number) => {
    wrap(x, y, r, (px, py) => {
      const g = ctx.createRadialGradient(px, py, 0, px, py, r);
      g.addColorStop(0, `rgba(${rgb},${alpha})`); g.addColorStop(1, `rgba(${rgb},0)`);
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill();
    });
  };

  // 1) damp mossy soil: big soft blotches of dark wet earth, bright dry earth and green moss film
  for (let k = 0; k < 70; k++) {
    const x = rnd() * S, y = rnd() * S, r = 34 + rnd() * 80, t = rnd();
    if (t < 0.38) { blob(A, x, y, r, '120,108,84', 0.34); blob(H, x, y, r, '80,80,80', 0.3); blob(R, x, y, r, '150,150,150', 0.55); } // wet dark soil
    else if (t < 0.7) { blob(A, x, y, r, '150,190,110', 0.3); blob(H, x, y, r, '150,150,150', 0.2); blob(R, x, y, r, '245,245,245', 0.4); } // moss film
    else { blob(A, x, y, r, '236,226,196', 0.3); blob(H, x, y, r, '130,130,130', 0.15); }
  }
  // 2) moss clumps: dense little cushions
  for (let k = 0; k < 520; k++) {
    const x = rnd() * S, y = rnd() * S, r = 3 + rnd() * 11, v = rnd();
    blob(A, x, y, r, v < 0.5 ? '128,176,88' : '96,148,72', 0.55);
    blob(H, x, y, r, '190,190,190', 0.5);
    blob(R, x, y, r, '250,250,250', 0.5);
  }
  // 3) gravel trail grit: small rounded stones with a dark rim and a pale top
  for (let k = 0; k < 1500; k++) {
    const x = rnd() * S, y = rnd() * S, rx = 1.4 + rnd() * 3.6, ry = rx * (0.65 + rnd() * 0.35), rot = rnd() * 3.14, l = 0.5 + rnd() * 0.5;
    const warm = rnd() < 0.5;
    wrap(x, y, rx + 2, (px, py) => {
      A.fillStyle = `rgb(${Math.round(l * (warm ? 235 : 215))},${Math.round(l * (warm ? 215 : 212))},${Math.round(l * (warm ? 180 : 205))})`;
      A.beginPath(); A.ellipse(px, py, rx, ry, rot, 0, 6.3); A.fill();
      A.strokeStyle = 'rgba(40,34,28,0.55)'; A.lineWidth = 0.8; A.stroke();
      const g = H.createRadialGradient(px, py, 0, px, py, rx + 0.6);
      g.addColorStop(0, 'rgba(255,255,255,0.95)'); g.addColorStop(0.7, 'rgba(210,210,210,0.8)'); g.addColorStop(1, 'rgba(80,80,80,0)');
      H.fillStyle = g; H.beginPath(); H.ellipse(px, py, rx + 0.6, ry + 0.6, rot, 0, 6.3); H.fill();
      R.fillStyle = gray(0.55 + rnd() * 0.2); R.beginPath(); R.ellipse(px, py, rx, ry, rot, 0, 6.3); R.fill();
    });
  }
  // 4) fallen pine needles: thin straw-coloured strokes, loosely aligned in drifts
  const needle = ['215,165,106', '201,143,85', '185,123,69', '150,100,58', '232,194,139', '120,84,50'];
  for (let k = 0; k < 3200; k++) {
    const x = rnd() * S, y = rnd() * S, len = 8 + rnd() * 13;
    const drift = Math.sin(x / 83 + Math.cos(y / 61) * 2) * 1.6;
    const ang = drift + (rnd() - 0.5) * 1.3, c = needle[Math.floor(rnd() * needle.length)];
    const dx = Math.cos(ang) * len, dy = Math.sin(ang) * len, w = 0.7 + rnd() * 0.7;
    wrap(x, y, len, (px, py) => {
      A.strokeStyle = `rgba(${c},${0.5 + rnd() * 0.3})`; A.lineWidth = w; A.beginPath(); A.moveTo(px, py); A.lineTo(px + dx, py + dy); A.stroke();
      H.strokeStyle = 'rgba(190,190,190,0.6)'; H.lineWidth = w; H.beginPath(); H.moveTo(px, py); H.lineTo(px + dx, py + dy); H.stroke();
      R.strokeStyle = 'rgba(240,240,240,0.6)'; R.lineWidth = w; R.beginPath(); R.moveTo(px, py); R.lineTo(px + dx, py + dy); R.stroke();
    });
  }
  // 5) flat rock plates breaking through the soil
  for (let k = 0; k < 34; k++) {
    const cx = rnd() * S, cy = rnd() * S, n = 6 + Math.floor(rnd() * 3), rad = 14 + rnd() * 30, v = 0.62 + rnd() * 0.3;
    const pts: [number, number][] = [];
    for (let i = 0; i < n; i++) { const a = (i / n) * 6.283 + rnd() * 0.5, rr = rad * (0.65 + rnd() * 0.5); pts.push([Math.cos(a) * rr, Math.sin(a) * rr * 0.8]); }
    wrap(cx, cy, rad * 1.3, (px, py) => {
      const path = () => { A.beginPath(); pts.forEach(([x, y], i) => (i ? A.lineTo(px + x, py + y) : A.moveTo(px + x, py + y))); A.closePath(); };
      path(); A.fillStyle = `rgba(${Math.round(v * 205)},${Math.round(v * 200)},${Math.round(v * 190)},0.78)`; A.fill(); A.strokeStyle = 'rgba(38,34,30,0.8)'; A.lineWidth = 1.6; A.stroke();
      H.beginPath(); pts.forEach(([x, y], i) => (i ? H.lineTo(px + x, py + y) : H.moveTo(px + x, py + y))); H.closePath();
      H.fillStyle = gray(0.7 + rnd() * 0.12); H.fill(); H.strokeStyle = gray(0.1); H.lineWidth = 2.4; H.stroke();
      R.beginPath(); pts.forEach(([x, y], i) => (i ? R.lineTo(px + x, py + y) : R.moveTo(px + x, py + y))); R.closePath();
      R.fillStyle = gray(0.78); R.fill();
    });
  }
  // 6) rocky crevices: meandering dark cracks (deep in the height map, near-black in the albedo)
  for (let k = 0; k < 30; k++) {
    let x = rnd() * S, y = rnd() * S, a = rnd() * 6.283;
    const steps = 30 + Math.floor(rnd() * 70), w = 1 + rnd() * 1.8;
    const path: [number, number][] = [[x, y]];
    for (let i = 0; i < steps; i++) { a += (rnd() - 0.5) * 0.9; x += Math.cos(a) * (3 + rnd() * 4); y += Math.sin(a) * (3 + rnd() * 4); path.push([x, y]); }
    for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) {
      const stroke = (ctx: CanvasRenderingContext2D, style: string, lw: number) => {
        ctx.strokeStyle = style; ctx.lineWidth = lw; ctx.lineJoin = 'round'; ctx.beginPath();
        path.forEach(([px, py], i) => (i ? ctx.lineTo(px + dx, py + dy) : ctx.moveTo(px + dx, py + dy))); ctx.stroke();
      };
      stroke(H, gray(0.12), w * 3.2); stroke(H, gray(0.0), w * 1.6);
      stroke(A, 'rgba(70,64,56,0.55)', w * 3.0); stroke(A, 'rgba(22,20,18,0.9)', w * 1.4);
      stroke(R, gray(1.0), w * 3.4);
    }
  }
  // a little film grain so close-ups never look smooth
  const gi = A.getImageData(0, 0, S, S), gd = gi.data;
  for (let i = 0; i < gd.length; i += 4) { const n = (rnd() - 0.5) * 22; gd[i] += n; gd[i + 1] += n; gd[i + 2] += n * 0.8; }
  A.putImageData(gi, 0, 0);

  // height -> tangent-space normal map (wrapped Sobel)
  const hd = H.getImageData(0, 0, S, S).data;
  const lum = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) lum[i] = hd[i * 4] / 255;
  const at = (i: number, j: number) => lum[((j + S) % S) * S + ((i + S) % S)];
  const cN = makeCanvas(S, S), N = cN.getContext('2d')!, nImg = N.createImageData(S, S), nd = nImg.data;
  const STR = 2.3;
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const dx = (at(i + 1, j - 1) + 2 * at(i + 1, j) + at(i + 1, j + 1) - at(i - 1, j - 1) - 2 * at(i - 1, j) - at(i - 1, j + 1)) * 0.25 * STR;
    const dy = (at(i - 1, j + 1) + 2 * at(i, j + 1) + at(i + 1, j + 1) - at(i - 1, j - 1) - 2 * at(i, j - 1) - at(i + 1, j - 1)) * 0.25 * STR;
    const il = 1 / Math.hypot(dx, dy, 1), k = (j * S + i) * 4;
    nd[k] = (-dx * il * 0.5 + 0.5) * 255; nd[k + 1] = (-dy * il * 0.5 + 0.5) * 255; nd[k + 2] = (il * 0.5 + 0.5) * 255; nd[k + 3] = 255;
  }
  N.putImageData(nImg, 0, 0);

  const mk = (c: HTMLCanvasElement, srgb: boolean) => {
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    return t;
  };
  cache = { albedo: mk(cA, true), normal: mk(cN, false), rough: mk(cR, false) };
  return cache;
}
