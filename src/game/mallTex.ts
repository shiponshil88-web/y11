import * as THREE from 'three';
import { makeCanvas, mulberry32 } from './math';

/** Procedural canvas textures for the Edenfall Galleria mall. */

const srgb = <T extends THREE.Texture>(t: T): T => {
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
};

/** polished cream / white marble: 2 x 2 slabs per tile (tile = 8 m), soft veining, gold-toned grout */
export function marbleTex(): THREE.CanvasTexture {
  const S = 1024, c = makeCanvas(S, S), g = c.getContext('2d')!;
  const rng = mulberry32(777);
  for (let i = 0; i < 2; i++)
    for (let j = 0; j < 2; j++) {
      const x0 = (i * S) / 2, y0 = (j * S) / 2, w = S / 2;
      g.save();
      g.beginPath(); g.rect(x0, y0, w, w); g.clip();
      const gr = g.createLinearGradient(x0, y0, x0 + w, y0 + w);
      const tone = (i + j) % 2 ? ['#f7f1e3', '#efe6d2'] : ['#fbf8ef', '#f3ead8'];
      gr.addColorStop(0, tone[0]); gr.addColorStop(1, tone[1]);
      g.fillStyle = gr; g.fillRect(x0, y0, w, w);
      // clouds
      for (let k = 0; k < 26; k++) {
        const rx = x0 + rng() * w, ry = y0 + rng() * w, rad = 40 + rng() * 120;
        const rg = g.createRadialGradient(rx, ry, 0, rx, ry, rad);
        rg.addColorStop(0, `rgba(${200 + rng() * 30 | 0},${185 + rng() * 25 | 0},${150 + rng() * 30 | 0},${0.06 + rng() * 0.08})`);
        rg.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = rg; g.fillRect(x0, y0, w, w);
      }
      // veins
      for (let k = 0; k < 9; k++) {
        g.beginPath();
        let x = x0 + rng() * w, y = y0 + rng() * w;
        g.moveTo(x, y);
        const a = rng() * Math.PI * 2;
        for (let s = 0; s < 7; s++) {
          x += Math.cos(a + (rng() - 0.5) * 1.4) * (30 + rng() * 60);
          y += Math.sin(a + (rng() - 0.5) * 1.4) * (30 + rng() * 60);
          g.lineTo(x, y);
        }
        g.strokeStyle = `rgba(${150 + rng() * 40 | 0},${130 + rng() * 30 | 0},${100 + rng() * 30 | 0},${0.1 + rng() * 0.18})`;
        g.lineWidth = 0.6 + rng() * 1.8;
        g.stroke();
      }
      g.restore();
    }
  g.strokeStyle = '#c8b58a'; g.lineWidth = 3;
  g.strokeRect(0, 0, S, S);
  g.beginPath(); g.moveTo(S / 2, 0); g.lineTo(S / 2, S); g.moveTo(0, S / 2); g.lineTo(S, S / 2); g.stroke();
  return srgb(new THREE.CanvasTexture(c));
}

/** limestone cladding: staggered 2 m x 1 m panels (tile = 4 m) */
export function limestoneTex(): THREE.CanvasTexture {
  const S = 512, c = makeCanvas(S, S), g = c.getContext('2d')!;
  const rng = mulberry32(4242);
  g.fillStyle = '#e4d9c1'; g.fillRect(0, 0, S, S);
  const pw = S / 2, ph = S / 4;
  for (let r = 0; r < 4; r++)
    for (let k = -1; k < 3; k++) {
      const x = k * pw + (r % 2 ? pw / 2 : 0), y = r * ph;
      const v = rng() * 18 - 9;
      g.fillStyle = `rgb(${228 + v | 0},${217 + v | 0},${192 + v | 0})`;
      g.fillRect(x + 1.5, y + 1.5, pw - 3, ph - 3);
      for (let n = 0; n < 24; n++) {
        g.fillStyle = `rgba(${150 + rng() * 40 | 0},${130 + rng() * 40 | 0},${100 + rng() * 30 | 0},${0.05 + rng() * 0.08})`;
        g.fillRect(x + rng() * pw, y + rng() * ph, 2 + rng() * 6, 1 + rng() * 2);
      }
    }
  g.strokeStyle = 'rgba(120,100,70,.55)'; g.lineWidth = 2.5;
  for (let r = 0; r < 4; r++) {
    g.beginPath(); g.moveTo(0, r * ph); g.lineTo(S, r * ph); g.stroke();
    for (let k = -1; k < 3; k++) { const x = k * pw + (r % 2 ? pw / 2 : 0); g.beginPath(); g.moveTo(x, r * ph); g.lineTo(x, r * ph + ph); g.stroke(); }
  }
  return srgb(new THREE.CanvasTexture(c));
}

/** warm travertine pavers for the front plaza (tile = 4 m, 1 m pavers) */
export function paverTex(): THREE.CanvasTexture {
  const S = 512, c = makeCanvas(S, S), g = c.getContext('2d')!;
  const rng = mulberry32(99);
  g.fillStyle = '#d8c9a8'; g.fillRect(0, 0, S, S);
  const n = 4, w = S / n;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const v = rng() * 16 - 8;
      g.fillStyle = `rgb(${224 + v | 0},${210 + v | 0},${180 + v | 0})`;
      g.fillRect(i * w + 2, j * w + 2, w - 4, w - 4);
      for (let k = 0; k < 40; k++) { g.fillStyle = `rgba(110,90,60,${0.04 + rng() * 0.07})`; g.fillRect(i * w + rng() * w, j * w + rng() * w, 1 + rng() * 3, 1 + rng() * 2); }
    }
  return srgb(new THREE.CanvasTexture(c));
}

/** dark granite setts for the valet driveway (tile = 4 m) */
export function driveTex(): THREE.CanvasTexture {
  const S = 512, c = makeCanvas(S, S), g = c.getContext('2d')!;
  const rng = mulberry32(31);
  g.fillStyle = '#2b2e35'; g.fillRect(0, 0, S, S);
  const n = 16, w = S / n;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n * 2; j++) {
      const v = rng() * 14;
      g.fillStyle = `rgb(${46 + v | 0},${49 + v | 0},${57 + v | 0})`;
      const off = j % 2 ? w / 2 : 0;
      g.fillRect(i * w + off + 1, (j * w) / 2 + 1, w - 2, w / 2 - 2);
    }
  return srgb(new THREE.CanvasTexture(c));
}

/* ------------------------------------------------------------------ signs */
export const SHOP_NAMES = [
  'MAISON ÉLAN', 'VELOUR COUTURE', 'ORCHIDÉE PARIS', 'LUMIÈRE ATELIER',
  'AUREUM WATCHES', 'CHRONOS & CO.', 'DIAMANT ROYAL', 'HORLOGE 1888',
  'NOVA TECH', 'PIXEL HOUSE', 'QUANTUM LABS', 'SONIC AUDIO',
  'CAFÉ LUMIÈRE', 'THE GOLDEN BEAN', 'PÂTISSERIE ROSE', 'SKYLINE LOUNGE',
];
const CAT_COL = ['#ff8fd0', '#ffd36b', '#6be7ff', '#ffb066'];
const FONT = '"Georgia","Times New Roman",serif';

/** 16 shop signs in a 2-column x 8-row atlas (each cell 512 x 64) */
export function shopSignAtlas(): THREE.CanvasTexture {
  const c = makeCanvas(1024, 512), g = c.getContext('2d')!;
  g.fillStyle = '#0c0a10'; g.fillRect(0, 0, 1024, 512);
  SHOP_NAMES.forEach((name, i) => {
    const col = i % 2, row = Math.floor(i / 2), x = col * 512, y = row * 64, cat = Math.floor(i / 4);
    const gr = g.createLinearGradient(x, y, x, y + 64);
    gr.addColorStop(0, '#1c1722'); gr.addColorStop(1, '#0d0b12');
    g.fillStyle = gr; g.fillRect(x + 2, y + 2, 508, 60);
    g.strokeStyle = CAT_COL[cat]; g.globalAlpha = 0.8; g.lineWidth = 2; g.strokeRect(x + 5, y + 5, 502, 54); g.globalAlpha = 1;
    g.fillStyle = CAT_COL[cat]; g.shadowColor = CAT_COL[cat]; g.shadowBlur = 8;
    g.font = `700 ${name.length > 14 ? 28 : 33}px ${FONT}`;
    g.textBaseline = 'middle';
    // wide letter-spacing
    const letters = name.split('');
    const sp = 4, widths = letters.map((ch) => g.measureText(ch).width + sp);
    let px = x + 256 - widths.reduce((a, b) => a + b, 0) / 2;
    g.textAlign = 'left';
    letters.forEach((ch, k) => { g.fillText(ch, px, y + 33); px += widths[k]; });
    g.shadowBlur = 0;
  });
  return srgb(new THREE.CanvasTexture(c));
}

/** grand sign: EDENFALL  GALLERIA (wide) */
export function mallSignTex(): THREE.CanvasTexture {
  const c = makeCanvas(2048, 256), g = c.getContext('2d')!;
  const bg = g.createLinearGradient(0, 0, 0, 256);
  bg.addColorStop(0, '#1b140a'); bg.addColorStop(1, '#0b0804');
  g.fillStyle = bg; g.fillRect(0, 0, 2048, 256);
  const gold = g.createLinearGradient(0, 40, 0, 200);
  gold.addColorStop(0, '#fff1b8'); gold.addColorStop(0.5, '#f2c14e'); gold.addColorStop(1, '#b8801f');
  g.strokeStyle = '#f2c14e'; g.lineWidth = 5; g.strokeRect(14, 14, 2020, 228);
  g.lineWidth = 2; g.strokeRect(26, 26, 1996, 204);
  g.fillStyle = gold; g.shadowColor = '#ffcf5c'; g.shadowBlur = 18;
  g.font = `700 150px ${FONT}`; g.textBaseline = 'middle'; g.textAlign = 'left';
  const t = 'EDENFALL GALLERIA';
  const sp = 16, ws = t.split('').map((ch) => g.measureText(ch).width + sp);
  let x = 1024 - ws.reduce((a, b) => a + b, 0) / 2;
  t.split('').forEach((ch, i) => { g.fillText(ch, x, 136); x += ws[i]; });
  return srgb(new THREE.CanvasTexture(c));
}

/** pylon / small label: one or two lines of text on dark bronze */
export function labelTex(lines: string[], w = 512, h = 256, color = '#f2c14e'): THREE.CanvasTexture {
  const c = makeCanvas(w, h), g = c.getContext('2d')!;
  g.fillStyle = '#120d07'; g.fillRect(0, 0, w, h);
  g.strokeStyle = color; g.lineWidth = 4; g.strokeRect(8, 8, w - 16, h - 16);
  g.fillStyle = color; g.shadowColor = color; g.shadowBlur = 14;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const fs = Math.min(h / (lines.length + 0.6), w / 8.4);
  g.font = `700 ${fs}px ${FONT}`;
  lines.forEach((ln, i) => g.fillText(ln.split('').join('\u200A'), w / 2, h / 2 + (i - (lines.length - 1) / 2) * fs * 1.15));
  return srgb(new THREE.CanvasTexture(c));
}

/* ------------------------------------------------------------------ boutique window displays (256 x 256, repeated along the shop front) */
export function displayTex(cat: number): THREE.CanvasTexture {
  const S = 256, c = makeCanvas(S, S), g = c.getContext('2d')!;
  const rng = mulberry32(500 + cat * 17);
  if (cat === 0) {
    // fashion: rose / violet backdrop, three mannequins in gowns under spotlights
    const bg = g.createLinearGradient(0, 0, 0, S);
    bg.addColorStop(0, '#5a2a68'); bg.addColorStop(1, '#f3a6c8');
    g.fillStyle = bg; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 3; i++) {
      const x = 42 + i * 86;
      const sp = g.createRadialGradient(x, 20, 2, x, 150, 90);
      sp.addColorStop(0, 'rgba(255,240,220,.7)'); sp.addColorStop(1, 'rgba(255,240,220,0)');
      g.fillStyle = sp; g.beginPath(); g.moveTo(x - 6, 14); g.lineTo(x + 6, 14); g.lineTo(x + 60, 240); g.lineTo(x - 60, 240); g.fill();
      const dress = ['#ffe9b8', '#1b1424', '#c0264b'][i];
      g.fillStyle = '#f3e3d0'; g.beginPath(); g.arc(x, 64, 11, 0, 7); g.fill();
      g.fillStyle = dress; g.beginPath(); g.moveTo(x - 9, 78); g.lineTo(x + 9, 78); g.lineTo(x + 7, 118); g.lineTo(x + 34, 232); g.lineTo(x - 34, 232); g.lineTo(x - 7, 118); g.closePath(); g.fill();
      g.fillStyle = 'rgba(255,255,255,.25)'; g.fillRect(x - 3, 90, 3, 130);
    }
    g.fillStyle = 'rgba(40,10,40,.6)'; g.fillRect(0, 232, S, 24);
  } else if (cat === 1) {
    // watches & jewellery: black glass cabinets, gold watches
    g.fillStyle = '#0b0d16'; g.fillRect(0, 0, S, S);
    const gl = g.createLinearGradient(0, 0, S, S);
    gl.addColorStop(0, 'rgba(255,215,120,.18)'); gl.addColorStop(1, 'rgba(255,215,120,0)');
    g.fillStyle = gl; g.fillRect(0, 0, S, S);
    for (let r = 0; r < 3; r++) {
      g.fillStyle = '#2a2433'; g.fillRect(8, 66 + r * 64, S - 16, 5);
      g.fillStyle = 'rgba(255,214,120,.25)'; g.fillRect(8, 71 + r * 64, S - 16, 8);
      for (let i = 0; i < 4; i++) {
        const x = 34 + i * 62, y = 46 + r * 64;
        g.fillStyle = '#d4a84b'; g.fillRect(x - 3, y - 14, 6, 28);
        g.fillStyle = '#d4a84b'; g.beginPath(); g.arc(x, y, 13, 0, 7); g.fill();
        g.fillStyle = (r + i) % 2 ? '#101826' : '#f5efe0'; g.beginPath(); g.arc(x, y, 10, 0, 7); g.fill();
        g.strokeStyle = (r + i) % 2 ? '#ffd36b' : '#222'; g.lineWidth = 1.5;
        g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - 7); g.moveTo(x, y); g.lineTo(x + 5, y + 2); g.stroke();
        g.fillStyle = 'rgba(255,255,255,.8)'; g.fillRect(x - 15, y - 15, 2, 2);
      }
    }
  } else if (cat === 2) {
    // tech: deep-blue wall of screens, laptops and phones
    const bg = g.createLinearGradient(0, 0, S, S);
    bg.addColorStop(0, '#071a38'); bg.addColorStop(1, '#0b3a6b');
    g.fillStyle = bg; g.fillRect(0, 0, S, S);
    g.strokeStyle = 'rgba(80,220,255,.14)'; g.lineWidth = 1;
    for (let i = 0; i < S; i += 16) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, S); g.moveTo(0, i); g.lineTo(S, i); g.stroke(); }
    const screen = (x: number, y: number, w: number, h: number, hue: number) => {
      g.fillStyle = '#05070c'; g.fillRect(x - 3, y - 3, w + 6, h + 6);
      const sg = g.createLinearGradient(x, y, x + w, y + h);
      sg.addColorStop(0, `hsl(${hue},95%,62%)`); sg.addColorStop(1, `hsl(${hue + 70},90%,48%)`);
      g.fillStyle = sg; g.fillRect(x, y, w, h);
      g.fillStyle = 'rgba(255,255,255,.35)';
      for (let k = 0; k < 4; k++) g.fillRect(x + 6, y + 6 + k * (h / 5), w * (0.3 + rng() * 0.5), 3);
    };
    screen(14, 20, 100, 62, 190); screen(128, 20, 112, 62, 280);
    screen(14, 100, 64, 100, 160); screen(92, 100, 70, 44, 40); screen(176, 100, 64, 100, 220); screen(92, 152, 70, 48, 320);
    g.fillStyle = '#1a2538'; g.fillRect(0, 214, S, 6);
    g.fillStyle = 'rgba(120,240,255,.5)'; g.fillRect(0, 220, S, 3);
  } else {
    // coffee / lounge: amber wood bar, pendant lamps, cups and bottles
    const bg = g.createLinearGradient(0, 0, 0, S);
    bg.addColorStop(0, '#4a2a14'); bg.addColorStop(1, '#a8672c');
    g.fillStyle = bg; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 4; i++) {
      const x = 32 + i * 64;
      g.strokeStyle = '#1a1008'; g.lineWidth = 2; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 34); g.stroke();
      const lg = g.createRadialGradient(x, 52, 2, x, 70, 60);
      lg.addColorStop(0, 'rgba(255,230,150,.9)'); lg.addColorStop(1, 'rgba(255,200,100,0)');
      g.fillStyle = lg; g.fillRect(x - 60, 20, 120, 120);
      g.fillStyle = '#ffe8a8'; g.beginPath(); g.arc(x, 44, 13, Math.PI, 0); g.fill();
    }
    g.fillStyle = '#2d1a0c'; g.fillRect(0, 110, S, 6);
    for (let i = 0; i < 9; i++) {
      g.fillStyle = ['#7a3b1a', '#c58a43', '#3b6a4a', '#e8d6a8'][i % 4];
      g.fillRect(10 + i * 27, 86 + (i % 2) * 8, 11, 24 - (i % 2) * 8);
    }
    g.fillStyle = '#5b3317'; g.fillRect(0, 150, S, 106);
    g.fillStyle = '#7e4b24'; g.fillRect(0, 150, S, 10);
    for (let i = 0; i < 5; i++) { const x = 24 + i * 50; g.fillStyle = '#f7efe0'; g.fillRect(x, 130, 22, 20); g.beginPath(); g.arc(x + 11, 130, 11, Math.PI, 0); g.fill(); }
  }
  // glass sheen
  const sh = g.createLinearGradient(0, 0, S, S);
  sh.addColorStop(0, 'rgba(255,255,255,.14)'); sh.addColorStop(0.35, 'rgba(255,255,255,0)'); sh.addColorStop(1, 'rgba(255,255,255,.06)');
  g.fillStyle = sh; g.fillRect(0, 0, S, S);
  return srgb(new THREE.CanvasTexture(c));
}
