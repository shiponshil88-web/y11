import * as THREE from 'three';
import { makeCanvas, mulberry32, rr, rpick } from './math';

const srgb = (t: THREE.Texture) => {
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
};

export function radialTex() {
  const c = makeCanvas(128, 128), g = c.getContext('2d')!;
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.35, 'rgba(255,255,255,.45)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  return srgb(new THREE.CanvasTexture(c));
}
export function sunTex() {
  const c = makeCanvas(256, 256), g = c.getContext('2d')!;
  const gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.07, 'rgba(255,255,255,1)');
  gr.addColorStop(0.12, 'rgba(255,240,210,.55)');
  gr.addColorStop(0.4, 'rgba(255,200,140,.14)');
  gr.addColorStop(1, 'rgba(255,200,140,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 256, 256);
  return srgb(new THREE.CanvasTexture(c));
}
export function beamTex() {
  const c = makeCanvas(256, 512), g = c.getContext('2d')!;
  g.filter = 'blur(8px)';
  const gr = g.createLinearGradient(0, 512, 0, 0);
  gr.addColorStop(0, 'rgba(255,255,255,.95)');
  gr.addColorStop(0.5, 'rgba(255,255,255,.3)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.beginPath();
  g.moveTo(108, 512); g.lineTo(148, 512); g.lineTo(236, 10); g.lineTo(20, 10);
  g.closePath();
  g.fill();
  return srgb(new THREE.CanvasTexture(c));
}

/* ------------------------------------------------------------------ glass facades */
const COOL = ['#d6ecff', '#bfe0ff', '#eaf6ff', '#a9d4ff'];
const WARM = ['#ffc15e', '#ffb347', '#ffd9a0', '#ffcf7a'];

export const FACADE_TILE_W = 24; // metres covered by one texture tile horizontally (8 window cells)
export const FACADE_TILE_H = 28.8; // metres covered vertically (8 floors)

export const FACADE_VARIANTS: { wall: string; glassTop: string; glassBot: string; lit: number }[] = [
  { wall: '#070d18', glassTop: '#2a4a70', glassBot: '#0d1a2e', lit: 0.55 },
  { wall: '#08121a', glassTop: '#2a5a66', glassBot: '#0c1e26', lit: 0.5 },
  { wall: '#0b0d14', glassTop: '#3a4256', glassBot: '#12151f', lit: 0.6 },
  { wall: '#060b16', glassTop: '#25406a', glassBot: '#0a1426', lit: 0.45 },
  { wall: '#0a0f12', glassTop: '#35525a', glassBot: '#10191d', lit: 0.58 },
  { wall: '#0c0a16', glassTop: '#3a3460', glassBot: '#120f24', lit: 0.5 },
];

export function makeFacadeMaterial(vi: number, env: THREE.Texture | null): THREE.MeshStandardMaterial {
  const V = FACADE_VARIANTS[vi % FACADE_VARIANTS.length];
  const r = mulberry32(9000 + vi * 77);
  const S = 512, cells = 8, cs = S / cells;
  const c1 = makeCanvas(S, S), g = c1.getContext('2d')!;
  const c2 = makeCanvas(S, S), e = c2.getContext('2d')!;
  g.fillStyle = V.wall;
  g.fillRect(0, 0, S, S);
  e.fillStyle = '#000';
  e.fillRect(0, 0, S, S);
  for (let row = 0; row < cells; row++) {
    const rowP = Math.min(1, Math.max(0, V.lit + (r() - 0.5) * 0.7));
    for (let col = 0; col < cells; col++) {
      const x = col * cs + 5, y = row * cs + 5, w = cs - 10, h = cs - 19;
      const lit = r() < rowP;
      const gr = g.createLinearGradient(0, y, 0, y + h);
      gr.addColorStop(0, V.glassTop);
      gr.addColorStop(1, V.glassBot);
      g.fillStyle = gr;
      g.fillRect(x, y, w, h);
      // soft diagonal sky reflection streak
      g.fillStyle = 'rgba(190,225,255,.07)';
      g.beginPath();
      g.moveTo(x, y + h * 0.7); g.lineTo(x + w * 0.55, y); g.lineTo(x + w * 0.8, y); g.lineTo(x, y + h);
      g.closePath();
      g.fill();
      // spandrel panel under every window
      g.fillStyle = 'rgba(0,0,0,.35)';
      g.fillRect(x, y + h, w, 8);
      if (lit) {
        e.globalAlpha = rr(r, 0.5, 1);
        e.fillStyle = r() < 0.52 ? rpick(r, COOL) : rpick(r, WARM);
        e.fillRect(x, y, w, h);
        if (r() < 0.3) { // half-drawn blinds
          e.globalAlpha = 0.55;
          e.fillStyle = '#000';
          e.fillRect(x, y, w, h * rr(r, 0.15, 0.5));
        }
        e.globalAlpha = 1;
      }
    }
  }
  // mullions
  g.fillStyle = 'rgba(140,185,235,.16)';
  for (let i = 0; i <= cells; i++) g.fillRect(i * cs - 1, 0, 2, S);
  g.fillStyle = 'rgba(140,185,235,.22)';
  for (let i = 0; i <= cells; i++) g.fillRect(0, i * cs - 1, S, 3);
  const map = srgb(new THREE.CanvasTexture(c1));
  const em = srgb(new THREE.CanvasTexture(c2));
  for (const t of [map, em]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
  }
  return new THREE.MeshStandardMaterial({
    map,
    emissiveMap: em,
    emissive: 0xffffff,
    emissiveIntensity: 0.05,
    roughness: 0.3,
    metalness: 0.55,
    envMap: env,
    envMapIntensity: 0.9,
  });
}

/* ------------------------------------------------------------------ signage (English / cyberpunk neon) */
export const SIGNS: [string, string][] = [
  ['NOVA', '#22d3ee'], ['AURORA', '#ff2bd6'], ['HELIX BANK', '#fbbf24'], ['VERTEX', '#a3e635'],
  ['LUMEN', '#fb7185'], ['ZENITH TOWER', '#818cf8'], ['APEX 24H', '#f97316'], ['CYBER MART', '#2dd4bf'],
  ['ORBITAL', '#60a5fa'], ['EDENFALL', '#ff2bd6'], ['SKYLINE HOTEL', '#fde047'], ['QUANTUM', '#22d3ee'],
  ['NEON DISTRICT', '#f472b6'], ['METRO CAFE', '#fb923c'],
];
export function makeSignMaterials(): THREE.MeshStandardMaterial[] {
  return SIGNS.map(([text, color]) => {
    const c = makeCanvas(512, 128), g = c.getContext('2d')!;
    g.fillStyle = '#04060c';
    g.fillRect(0, 0, 512, 128);
    g.shadowColor = color; g.shadowBlur = 14; g.strokeStyle = color; g.lineWidth = 6;
    g.strokeRect(10, 10, 492, 108);
    const size = text.length > 10 ? 50 : text.length > 7 ? 58 : 68;
    g.font = `bold ${size}px "Orbitron","Segoe UI",Arial,sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = color;
    g.fillText(text, 256, 68);
    const t = srgb(new THREE.CanvasTexture(c));
    t.anisotropy = 4;
    return new THREE.MeshStandardMaterial({ color: 0x05070c, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.2, roughness: 0.6 });
  });
}

/* ------------------------------------------------------------------ ground-ish */
export function sidewalkTex() {
  const c = makeCanvas(128, 128), g = c.getContext('2d')!;
  g.fillStyle = '#4a5163';
  g.fillRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(0,0,0,.35)';
  g.lineWidth = 2;
  for (let i = 0; i <= 128; i += 32) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 128); g.stroke();
    g.beginPath(); g.moveTo(0, i); g.lineTo(128, i); g.stroke();
  }
  g.fillStyle = 'rgba(255,255,255,.035)';
  for (let k = 0; k < 40; k++) g.fillRect(Math.random() * 128, Math.random() * 128, 6, 6);
  const t = srgb(new THREE.CanvasTexture(c));
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / 4, 1 / 4);
  t.anisotropy = 4;
  return t;
}

export function helipadTex() {
  const c = makeCanvas(256, 256), g = c.getContext('2d')!;
  g.fillStyle = '#1a1f2b';
  g.beginPath(); g.arc(128, 128, 126, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#fbbf24'; g.lineWidth = 10;
  g.beginPath(); g.arc(128, 128, 112, 0, Math.PI * 2); g.stroke();
  g.fillStyle = '#f8fafc';
  g.font = 'bold 150px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('H', 128, 138);
  return srgb(new THREE.CanvasTexture(c));
}

/** A soft sky-gradient environment so dark glass reflects "sky" (intensity is tied to daylight). */
export function makeSkyEnv(renderer: THREE.WebGLRenderer): THREE.Texture | null {
  try {
    return buildSkyEnv(renderer);
  } catch {
    return null;
  }
}
function buildSkyEnv(renderer: THREE.WebGLRenderer): THREE.Texture {
  const c = makeCanvas(256, 128), g = c.getContext('2d')!;
  const gr = g.createLinearGradient(0, 0, 0, 128);
  gr.addColorStop(0, '#4f9fe0');
  gr.addColorStop(0.42, '#bfe3f6');
  gr.addColorStop(0.5, '#e6f3fa');
  gr.addColorStop(0.52, '#38404f');
  gr.addColorStop(1, '#161a24');
  g.fillStyle = gr;
  g.fillRect(0, 0, 256, 128);
  const tex = srgb(new THREE.CanvasTexture(c));
  tex.mapping = THREE.EquirectangularReflectionMapping;
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromEquirectangular(tex);
  pm.dispose();
  tex.dispose();
  return rt.texture;
}

/* ------------------------------------------------------------------ procedural asphalt */
/** One tile covers ASPHALT_TILE metres in both directions and is centred on an avenue axis, so the pattern
 *  lines up with every avenue (avenues are 200 m apart; the in-between repeats lie under the sidewalk slabs). */
export const ASPHALT_TILE = 100;
export function asphaltTex(): THREE.Texture {
  const S = 2048, ppm = S / ASPHALT_TILE; // ~20 px per metre
  const c = makeCanvas(S, S), g = c.getContext('2d')!;
  const img = g.createImageData(S, S), d = img.data;
  const r = mulberry32(424242);
  // tyre-wear tracks: soft dark/smooth ribbons under each wheel of every lane (centred on the avenue axis)
  const LANES = [3.8, 7.4, 11.0];
  const track = new Float32Array(S); // 0..1 wear for a 1-D cross-section (distance from the axis)
  for (let i = 0; i < S; i++) {
    const off = Math.abs((i + 0.5) / ppm - ASPHALT_TILE / 2);
    let w = 0;
    for (const lc of LANES) for (const dx of [-0.92, 0.92]) {
      const q = (off - (lc + dx)) / 0.42;
      w += Math.exp(-q * q);
    }
    track[i] = Math.min(1, w);
  }
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const wear = Math.min(1, track[x] + track[y]);
      // dark charcoal base with low-frequency mottling + per-pixel noise
      let v = 30 + (r() - 0.5) * 11 + Math.sin(x * 0.013 + Math.sin(y * 0.021) * 2) * 2.2 + Math.sin(y * 0.017 + x * 0.004) * 1.8;
      v -= wear * 7; // worn tracks are darker & more polished
      const k = r();
      if (k > 0.985) v += 38 + r() * 46 * (1 - wear * 0.6); // fine pale aggregate speckles
      else if (k < 0.012) v -= 14; // pits
      const i = (y * S + x) * 4;
      d[i] = v; d[i + 1] = v + 1.5; d[i + 2] = v + 5;
      d[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  // hairline cracks + a few tar patches
  g.lineCap = 'round';
  for (let k = 0; k < 60; k++) {
    let px = r() * S, py = r() * S;
    g.strokeStyle = `rgba(6,7,10,${0.35 + r() * 0.3})`; g.lineWidth = 1 + r() * 1.2;
    g.beginPath(); g.moveTo(px, py);
    for (let s = 0; s < 6; s++) { px += (r() - 0.5) * 60; py += (r() - 0.5) * 60; g.lineTo(px, py); }
    g.stroke();
  }
  for (let k = 0; k < 14; k++) {
    g.fillStyle = `rgba(8,9,13,${0.18 + r() * 0.16})`;
    g.beginPath(); g.ellipse(r() * S, r() * S, 30 + r() * 80, 14 + r() * 40, r() * 3, 0, Math.PI * 2); g.fill();
  }
  const t = srgb(new THREE.CanvasTexture(c));
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 16;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
