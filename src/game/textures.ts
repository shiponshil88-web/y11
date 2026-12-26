import * as THREE from 'three';
import { makeCanvas } from './math';
import { makeInteriorMaterial, type InteriorStyle } from './interiorMat';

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

/* ------------------------------------------------------------------ glass facades (parallax interiors: interiorMat.ts) */
export const FACADE_TILE_W = 24; // metres covered by one uv unit horizontally (8 window cells)
export const FACADE_TILE_H = 28.8; // metres covered vertically (8 floors)

/** reflective tinted-glass colour + share of lit rooms per tower style */
export const FACADE_VARIANTS: InteriorStyle[] = [
  { glass: '#4c6c92', lit: 0.56 },
  { glass: '#457a82', lit: 0.5 },
  { glass: '#646a7c', lit: 0.6 },
  { glass: '#44628f', lit: 0.46 },
  { glass: '#5a747a', lit: 0.58 },
  { glass: '#62588a', lit: 0.5 },
];

export function makeFacadeMaterial(vi: number, env: THREE.Texture | null): THREE.MeshStandardMaterial {
  return makeInteriorMaterial(FACADE_VARIANTS[vi % FACADE_VARIANTS.length], env);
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
