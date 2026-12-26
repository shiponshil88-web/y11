import * as THREE from 'three';
import { makeCanvas, mulberry32, rr, rpick, type Rng } from './math';
import { glowTex } from './shared';

/**
 * Times Square style LED advertising: vivid multi-colour procedural ad slides that flip every few seconds,
 * scrolling ticker strips that wrap around tower facades, and coloured light spill on the road at every junction.
 */
export type LedKind = 'wide' | 'tall' | 'wrap';
export interface Led {
  kind: LedKind;
  mat: THREE.MeshBasicMaterial;
  tex: THREE.CanvasTexture;
  slides: number;
  period: number; // seconds per slide
  phase: number;
  scroll: number; // wrap strips: texture widths per second
}
export interface LedSet {
  all: Led[];
  byKind: Record<LedKind, number[]>;
  spill: THREE.MeshBasicMaterial[];
  update: (t: number, neon: number) => void;
}

/** metres covered by one repeat of a wrap-around ticker strip (strip is 8 m high, canvas aspect 8:1) */
export const WRAP_TILE_W = 64;
export const WRAP_H = 8;

const PALETTES = [
  ['#ff2bd6', '#22d3ee', '#fde047'], ['#ff6a00', '#ff0080', '#7c3aed'], ['#00f5a0', '#00d9f5', '#6366f1'],
  ['#fde047', '#f97316', '#ef4444'], ['#22d3ee', '#3b82f6', '#a855f7'], ['#f43f5e', '#fb923c', '#facc15'],
  ['#84cc16', '#06b6d4', '#d946ef'], ['#ff1744', '#ff9100', '#ffee58'], ['#00e5ff', '#d500f9', '#ffffff'],
];
const BRANDS = [
  'NEON COLA', 'HYPER', 'SHIBUYA 109', 'TOKYO BEAT', 'SKYPAY', 'MEGA SALE', 'NOVA PHONE', 'STREAM+', 'RAMEN KING',
  'DREAMLIFE', 'NEON CITY', 'KARAOKE CLUB', 'SKYLINE LIVE', 'NOODLE BAR', 'TURBO', 'PIXEL WORLD', 'BLOOM', 'AIRWAVE', 'MOONLIGHT', 'GLITCH FM', 'KAIJU TOYS', 'ELECTRA',
];
const TAGS = ['JUST DROPPED', 'TONIGHT ONLY', 'LIVE NOW', '50% OFF', 'NEW DROP', 'TONIGHT 9PM', 'TRY IT FREE', 'LIMITED', 'WORLD TOUR', 'OPEN 24H', 'FEEL THE BEAT'];

type Ctx = CanvasRenderingContext2D;
const FONT = '"Orbitron","Segoe UI",Arial,sans-serif';

/** fit a single line of bold text into maxW */
function fitText(g: Ctx, text: string, maxW: number, size: number) {
  g.font = `900 ${size}px ${FONT}`;
  const w = g.measureText(text).width;
  if (w > maxW) g.font = `900 ${Math.floor((size * maxW) / w)}px ${FONT}`;
}

function drawAd(g: Ctx, x0: number, y0: number, w: number, h: number, r: Rng, kind: LedKind) {
  const pal = rpick(r, PALETTES);
  g.save();
  g.beginPath(); g.rect(x0, y0, w, h); g.clip();
  g.translate(x0, y0);
  // vivid gradient background
  const a = r() * Math.PI * 2;
  const gr = g.createLinearGradient(w / 2 - Math.cos(a) * w * 0.6, h / 2 - Math.sin(a) * h * 0.6, w / 2 + Math.cos(a) * w * 0.6, h / 2 + Math.sin(a) * h * 0.6);
  gr.addColorStop(0, pal[0]); gr.addColorStop(0.55, pal[1]); gr.addColorStop(1, pal[2]);
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
  // bold geometric shapes
  const shape = Math.floor(r() * 4);
  g.globalAlpha = 0.5;
  if (shape === 0) {
    for (let k = 0; k < 5; k++) { g.fillStyle = pal[k % 3]; g.beginPath(); g.arc(r() * w, r() * h, (0.15 + r() * 0.3) * Math.min(w, h), 0, Math.PI * 2); g.fill(); }
  } else if (shape === 1) {
    for (let k = -4; k < 12; k++) { g.fillStyle = pal[k & 1 ? 2 : 0]; g.beginPath(); g.moveTo(k * w * 0.14, 0); g.lineTo(k * w * 0.14 + w * 0.07, 0); g.lineTo(k * w * 0.14 + w * 0.07 - h * 0.5, h); g.lineTo(k * w * 0.14 - h * 0.5, h); g.fill(); }
  } else if (shape === 2) {
    g.strokeStyle = '#fff'; g.lineWidth = Math.min(w, h) * 0.04;
    const cx = r() * w, cy = r() * h;
    for (let k = 1; k < 8; k++) { g.beginPath(); g.arc(cx, cy, k * Math.min(w, h) * 0.12, 0, Math.PI * 2); g.stroke(); }
  } else {
    // sunburst
    const cx = w / 2, cy = h * 0.5;
    for (let k = 0; k < 18; k++) { g.fillStyle = k & 1 ? pal[2] : pal[0]; g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, Math.max(w, h), (k / 18) * Math.PI * 2, ((k + 1) / 18) * Math.PI * 2); g.fill(); }
  }
  g.globalAlpha = 1;
  // equaliser bars along the bottom
  g.fillStyle = 'rgba(255,255,255,.75)';
  const bars = kind === 'tall' ? 8 : 18, bw = w / bars;
  for (let k = 0; k < bars; k++) { const bh = h * (0.06 + r() * 0.14); g.fillRect(k * bw + bw * 0.15, h - bh, bw * 0.7, bh); }
  // brand + tag
  const brand = rpick(r, BRANDS), tag = rpick(r, TAGS);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.shadowColor = pal[1]; g.shadowBlur = Math.min(w, h) * 0.08;
  g.fillStyle = '#fff';
  if (kind === 'tall') {
    const words = brand.split(' ');
    const lh = h / (words.length + 2.4);
    words.forEach((wd, i) => { fitText(g, wd, w * 0.86, lh * 0.8); g.fillText(wd, w / 2, h * 0.14 + lh * (i + 0.6)); });
  } else {
    fitText(g, brand, w * 0.86, h * 0.34);
    g.fillText(brand, w / 2, h * 0.38);
  }
  g.shadowBlur = 0;
  const ty = kind === 'tall' ? h * 0.8 : h * 0.72;
  fitText(g, tag, w * 0.7, kind === 'tall' ? w * 0.13 : h * 0.15);
  const tw = g.measureText(tag).width + w * 0.05, th = kind === 'tall' ? w * 0.2 : h * 0.22;
  g.fillStyle = 'rgba(0,0,0,.72)';
  g.beginPath(); g.roundRect(w / 2 - tw / 2, ty - th / 2, tw, th, th * 0.3); g.fill();
  g.fillStyle = pal[2]; g.fillText(tag, w / 2, ty + 1);
  // LED pixel mask
  g.fillStyle = 'rgba(0,0,0,.3)';
  for (let x = 0; x < w; x += 4) g.fillRect(x, 0, 1, h);
  for (let y = 0; y < h; y += 4) g.fillRect(0, y, w, 1);
  g.restore();
}

function drawTicker(g: Ctx, W: number, H: number, r: Rng) {
  const cells = 4, cw = W / cells;
  for (let i = 0; i < cells; i++) {
    const pal = rpick(r, PALETTES);
    const gr = g.createLinearGradient(i * cw, 0, (i + 1) * cw, H);
    gr.addColorStop(0, pal[0]); gr.addColorStop(0.5, pal[1]); gr.addColorStop(1, pal[2]);
    g.fillStyle = gr; g.fillRect(i * cw, 0, cw, H);
    // chevrons
    g.fillStyle = 'rgba(255,255,255,.28)';
    for (let k = 0; k < 7; k++) {
      const x = i * cw + k * (cw / 7);
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 26, H / 2); g.lineTo(x, H); g.lineTo(x + 12, H); g.lineTo(x + 38, H / 2); g.lineTo(x + 12, 0); g.fill();
    }
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = '#000'; g.shadowBlur = 10; g.fillStyle = '#fff';
    const t = rpick(r, BRANDS) + '  ·  ' + rpick(r, TAGS);
    fitText(g, t, cw * 0.92, H * 0.5);
    g.fillText(t, i * cw + cw / 2, H / 2);
    g.shadowBlur = 0;
  }
  g.fillStyle = 'rgba(0,0,0,.32)';
  for (let x = 0; x < W; x += 4) g.fillRect(x, 0, 1, H);
  for (let y = 0; y < H; y += 4) g.fillRect(0, y, W, 1);
}

export function makeLedSet(seed = 777): LedSet {
  const r = mulberry32(seed);
  const all: Led[] = [];
  const byKind: Record<LedKind, number[]> = { wide: [], tall: [], wrap: [] };

  const add = (kind: LedKind, cw: number, ch: number, slides: number, draw: (g: Ctx) => void) => {
    const c = makeCanvas(cw, ch), g = c.getContext('2d')!;
    draw(g);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    if (kind === 'wrap') tex.wrapS = THREE.RepeatWrapping;
    else tex.repeat.set(1 / slides, 1);
    const mat = new THREE.MeshBasicMaterial({ map: tex, color: 0xffffff });
    byKind[kind].push(all.length);
    all.push({ kind, mat, tex, slides, period: rr(r, 3.2, 5.6), phase: r() * 10, scroll: rr(r, 0.012, 0.03) * (r() < 0.5 ? 1 : -1) });
  };

  for (let i = 0; i < 8; i++) add('wide', 2048, 256, 4, (g) => { for (let s = 0; s < 4; s++) drawAd(g, s * 512, 0, 512, 256, r, 'wide'); });
  for (let i = 0; i < 6; i++) add('tall', 1024, 512, 4, (g) => { for (let s = 0; s < 4; s++) drawAd(g, s * 256, 0, 256, 512, r, 'tall'); });
  for (let i = 0; i < 5; i++) add('wrap', 2048, 256, 1, (g) => drawTicker(g, 2048, 256, r));

  // coloured light spill that the screens throw on the tarmac (additive, strength follows the neon level)
  const spill = ['#ff2bd6', '#22d3ee', '#ffb020', '#8b5cf6'].map(
    (c) => new THREE.MeshBasicMaterial({ map: glowTex, color: c, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false })
  );

  const update = (t: number, neon: number) => {
    const base = 0.85 + 0.17 * neon; // bright even at noon; at night the hottest pixels cross the bloom threshold without washing out
    for (let i = 0; i < all.length; i++) {
      const L = all[i];
      if (L.kind === 'wrap') {
        L.tex.offset.x = (t * L.scroll) % 1;
        L.mat.color.setScalar(base * (0.94 + 0.06 * Math.sin(t * 3 + i)));
      } else {
        const q = t / L.period + L.phase, idx = Math.floor(q) % L.slides, f = q - Math.floor(q);
        L.tex.offset.x = idx / L.slides;
        const flick = f < 0.05 ? 0.35 + 0.65 * (f / 0.05) : 1; // quick dim between slides, like a real LED wall
        L.mat.color.setScalar(base * flick * (0.95 + 0.05 * Math.sin(t * 7 + i * 2)));
      }
    }
    const so = Math.min(0.4, neon * 0.12);
    spill.forEach((m, i) => (m.opacity = so * (0.85 + 0.15 * Math.sin(t * 1.7 + i * 1.9))));
  };
  return { all, byKind, spill, update };
}
