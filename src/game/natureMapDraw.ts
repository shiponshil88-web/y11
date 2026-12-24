import { NATURE_MAP, naturalH, vnoise, BR, CONN_Z } from './route';

/**
 * NATURE EXPANSION on the maps: the connector highway, the SUSPENSION BRIDGE and the PINE FOREST HIGHWAY over the far-side island.
 * `drawNatureBase` runs in world space (the context is already transformed); `px` = world units per screen pixel.
 */
export const BRIDGE_COL = '#fde68a';
export const FOREST_COL = '#34d399';

let layer: { canvas: HTMLCanvasElement; x0: number; z0: number; w: number; h: number } | null = null;
/** the island as a small raster (sea cells stay transparent so the ocean shows through); built once and shared by both maps */
function islandLayer() {
  if (layer) return layer;
  const I = NATURE_MAP.island, CS = 9;
  const w = Math.ceil((I.x1 - I.x0) / CS), h = Math.ceil((I.z1 - I.z0) / CS);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d')!;
  const img = g.createImageData(w, h), d = img.data;
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const x = I.x0 + (i + 0.5) * CS, z = I.z0 + (j + 0.5) * CS, hh = naturalH(x, z), k = (j * w + i) * 4;
      if (hh < -0.4) { d[k + 3] = 0; continue; }
      let r: number, gg: number, b: number;
      if (hh < 1.4) { r = 214; gg = 196; b = 150; } // beach strip
      else {
        const n = vnoise(x / 48, z / 48), hf = Math.min(1, hh / 38);
        // deep conifer green, a touch lighter on the high ground; darker mottling = denser forest
        r = 20 + 26 * hf + 10 * n; gg = 60 + 46 * hf + 16 * n; b = 28 + 20 * hf + 6 * n;
      }
      d[k] = r; d[k + 1] = gg; d[k + 2] = b; d[k + 3] = 255;
    }
  g.putImageData(img, 0, 0);
  layer = { canvas: c, x0: I.x0, z0: I.z0, w: w * CS, h: h * CS };
  return layer;
}

export function drawNatureBase(g: CanvasRenderingContext2D, px: number) {
  const L = islandLayer(), N = NATURE_MAP;
  g.save();
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(L.canvas, L.x0, L.z0, L.w, L.h);
  g.restore();

  g.save();
  g.lineCap = 'butt'; g.lineJoin = 'round';
  // ---- PINE FOREST HIGHWAY: casing, asphalt, yellow centre line, turnaround
  const path = new Path2D();
  N.path.forEach(([x, z], i) => (i ? path.lineTo(x, z) : path.moveTo(x, z)));
  g.strokeStyle = '#05080f'; g.lineWidth = Math.max(12.5, 4 * px); g.stroke(path);
  g.strokeStyle = '#7283ad'; g.lineWidth = Math.max(10.4, 2.8 * px); g.stroke(path);
  g.strokeStyle = 'rgba(250,204,21,.9)'; g.lineWidth = Math.max(1.6, 0.7 * px); g.setLineDash([Math.max(8, 3 * px), Math.max(6, 2 * px)]); g.stroke(path); g.setLineDash([]);
  g.fillStyle = '#7283ad'; g.strokeStyle = '#05080f'; g.lineWidth = Math.max(3, 1 * px);
  g.beginPath(); g.arc(N.bulb.x, N.bulb.z, N.bulb.r, 0, Math.PI * 2); g.fill(); g.stroke();

  // ---- CONNECTOR + SUSPENSION BRIDGE (z = -200): wide cream deck, twin towers, main cables
  const b = N.bridge, wDeck = Math.max(22, 6 * px);
  g.strokeStyle = '#05080f'; g.lineWidth = wDeck + Math.max(3, 1.4 * px);
  g.beginPath(); g.moveTo(b.x0 + 8, b.z); g.lineTo(b.x1, b.z); g.stroke();
  g.strokeStyle = BRIDGE_COL; g.lineWidth = wDeck;
  g.beginPath(); g.moveTo(b.x0 + 8, b.z); g.lineTo(b.x1, b.z); g.stroke();
  g.strokeStyle = '#7283ad'; g.lineWidth = wDeck * 0.55; // the connector's asphalt on the beach + approach
  g.beginPath(); g.moveTo(b.x0 + 8, b.z); g.lineTo(b.rampEnd, b.z); g.stroke();
  g.strokeStyle = 'rgba(15,23,42,.85)'; g.lineWidth = Math.max(1.4, 0.55 * px); g.setLineDash([Math.max(6, 2.4 * px), Math.max(5, 2 * px)]);
  g.beginPath(); g.moveTo(b.x0 + 8, b.z); g.lineTo(b.x1, b.z); g.stroke(); g.setLineDash([]);
  // cables (thin arcs, offset a little so they read as a sweeping suspension profile)
  g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = Math.max(1.2, 0.5 * px);
  for (const side of [-1, 1]) {
    g.beginPath();
    g.moveTo(BR.rampEnd, b.z + side * 6);
    g.quadraticCurveTo(b.towers[0], b.z + side * 18, b.towers[0], b.z + side * 15);
    g.quadraticCurveTo((b.towers[0] + b.towers[1]) / 2, b.z + side * 2, b.towers[1], b.z + side * 15);
    g.quadraticCurveTo(b.towers[1], b.z + side * 18, BR.end, b.z + side * 6);
    g.stroke();
  }
  g.fillStyle = '#ffffff'; g.strokeStyle = '#05080f'; g.lineWidth = Math.max(1.4, 0.5 * px);
  for (const tx of b.towers) for (const side of [-1, 1]) { g.beginPath(); g.rect(tx - 6, CONN_Z + side * 13.2 - 5, 12, 10); g.fill(); g.stroke(); }
  g.restore();
}

/** upright icons for the pins (screen space, size = radius) */
export function drawBridgeGlyph(g: CanvasRenderingContext2D, x: number, y: number, s: number) {
  g.save();
  g.translate(x, y);
  g.strokeStyle = BRIDGE_COL; g.fillStyle = BRIDGE_COL; g.lineWidth = Math.max(1, s * 0.16); g.lineCap = 'round';
  g.beginPath(); g.moveTo(-s, s * 0.45); g.lineTo(s, s * 0.45); g.stroke(); // deck
  g.fillRect(-s * 0.62, -s * 0.8, s * 0.18, s * 1.25); g.fillRect(s * 0.44, -s * 0.8, s * 0.18, s * 1.25); // towers
  g.beginPath(); g.moveTo(-s, s * 0.4); g.quadraticCurveTo(-s * 0.6, -s * 0.8, -s * 0.53, -s * 0.8); g.quadraticCurveTo(0, s * 0.35, s * 0.53, -s * 0.8); g.quadraticCurveTo(s * 0.6, -s * 0.8, s, s * 0.4); g.stroke(); // cable
  g.restore();
}
export function drawPineGlyph(g: CanvasRenderingContext2D, x: number, y: number, s: number) {
  g.save();
  g.translate(x, y);
  g.fillStyle = '#86efac';
  for (const [oy, w] of [[-0.95, 0.5], [-0.35, 0.75], [0.25, 1.0]] as [number, number][]) {
    g.beginPath(); g.moveTo(0, s * oy - s * 0.15); g.lineTo(s * w, s * (oy + 0.7)); g.lineTo(-s * w, s * (oy + 0.7)); g.closePath(); g.fill();
  }
  g.fillStyle = '#a16207'; g.fillRect(-s * 0.12, s * 0.9, s * 0.24, s * 0.4);
  g.restore();
}
