import { NATURE_MAP, naturalH, vnoise, BR, CONN_Z } from './route';
import { OFFROAD_MAP, mtnRise } from './offroad';
import { RIVER_MAP } from './rivers';

/**
 * NATURE EXPANSION on the maps: the connector highway, the SUSPENSION BRIDGE and the PINE FOREST HIGHWAY over the far-side island.
 * `drawNatureBase` runs in world space (the context is already transformed); `px` = world units per screen pixel.
 */
export const BRIDGE_COL = '#fde68a';
export const FOREST_COL = '#34d399';
export const MOUNTAIN_COL = '#fcd34d';
export const TRAIL_COL = '#c68a52';
export const RIVER_COL = '#7dd3fc';
export const BRIDGE_WOOD = '#fcd34d';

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
        // the mountain massif: grey-brown rock, lighter towards the summit
        const rise = mtnRise(x, z);
        if (rise > 2) {
          const u = Math.min(1, rise / 40), top = Math.min(1, rise / 150), nn = 0.85 + 0.3 * vnoise(x / 14, z / 14);
          r = (r + (118 + 70 * top - r) * u) * nn; gg = (gg + (104 + 66 * top - gg) * u) * nn; b = (b + (88 + 58 * top - b) * u) * nn;
        }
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

  // ---- MOUNTAIN RIVER STREAMS (2 winding creeks from the highlands to the sea): dark casing, bright blue water, pale flow highlight
  g.save();
  g.lineCap = 'round'; g.lineJoin = 'round';
  for (const r of RIVER_MAP.rivers) {
    const rp = new Path2D();
    r.path.forEach(([x, z], i) => (i ? rp.lineTo(x, z) : rp.moveTo(x, z)));
    const w = Math.max(r.hw * 1.7, 3.4 * px);
    g.strokeStyle = 'rgba(6,40,66,.92)'; g.lineWidth = w + Math.max(1.8, 1.0 * px); g.stroke(rp);
    g.strokeStyle = '#38bdf8'; g.lineWidth = w; g.stroke(rp);
    g.strokeStyle = 'rgba(224,247,255,.8)'; g.lineWidth = Math.max(0.9, w * 0.22); g.setLineDash([Math.max(7, 2.6 * px), Math.max(6, 2.2 * px)]); g.stroke(rp); g.setLineDash([]);
  }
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

  // ---- DIRT OFF-ROAD TRAILS (2 loops + crossover + summit link): dark casing, earthy brown core, dashed tyre-rut highlight
  const O = OFFROAD_MAP;
  for (const t of O.trails) {
    const tp = new Path2D();
    t.path.forEach(([x, z], i) => (i ? tp.lineTo(x, z) : tp.moveTo(x, z)));
    g.strokeStyle = '#1e1208'; g.lineWidth = Math.max(5.2, 1.9 * px); g.stroke(tp);
    g.strokeStyle = TRAIL_COL; g.lineWidth = Math.max(3.2, 1.1 * px); g.stroke(tp);
    g.strokeStyle = 'rgba(255,236,200,.55)'; g.lineWidth = Math.max(0.9, 0.34 * px); g.setLineDash([Math.max(5, 1.8 * px), Math.max(4, 1.5 * px)]); g.stroke(tp); g.setLineDash([]);
  }
  // ---- MOUNTAIN SWITCHBACK ROAD + scenic turnouts + summit lookout
  {
    const mp = new Path2D();
    O.mountain.path.forEach(([x, z], i) => (i ? mp.lineTo(x, z) : mp.moveTo(x, z)));
    g.strokeStyle = '#05080f'; g.lineWidth = Math.max(7, 2.3 * px); g.stroke(mp);
    g.strokeStyle = '#b4b9c9'; g.lineWidth = Math.max(4.6, 1.5 * px); g.stroke(mp);
    g.strokeStyle = 'rgba(250,204,21,.9)'; g.lineWidth = Math.max(1.1, 0.4 * px); g.setLineDash([Math.max(5, 1.8 * px), Math.max(4, 1.4 * px)]); g.stroke(mp); g.setLineDash([]);
    for (const p of O.pads) {
      g.fillStyle = '#b4b9c9'; g.strokeStyle = '#05080f'; g.lineWidth = Math.max(1.6, 0.6 * px);
      g.beginPath(); g.arc(p.x, p.z, Math.max(p.r, 3.4 * px), 0, Math.PI * 2); g.fill(); g.stroke();
    }
    const sm = O.summit;
    g.fillStyle = '#fcd34d'; g.strokeStyle = '#05080f'; g.lineWidth = Math.max(1.4, 0.5 * px);
    const r = Math.max(8, 3.2 * px);
    g.beginPath(); g.moveTo(sm.x, sm.z - r); g.lineTo(sm.x + r * 0.9, sm.z + r * 0.7); g.lineTo(sm.x - r * 0.9, sm.z + r * 0.7); g.closePath(); g.fill(); g.stroke();
  }
  // ---- the 6 open guardrail gaps (trailheads)
  for (const gp of O.gaps) {
    g.fillStyle = '#fb923c'; g.strokeStyle = '#05080f'; g.lineWidth = Math.max(1.2, 0.45 * px);
    g.beginPath(); g.arc(gp.x, gp.z, Math.max(5, 1.9 * px), 0, Math.PI * 2); g.fill(); g.stroke();
  }

  // ---- RUSTIC TIMBER BRIDGES where the highway / dirt trails cross the rivers
  for (const b of RIVER_MAP.bridges) {
    g.save();
    g.translate(b.x, b.z); g.rotate(Math.atan2(b.tz, b.tx));
    const L = Math.max(b.len, 10 * px), Wd = Math.max(b.hw * 2 * 1.05, 4.6 * px);
    g.fillStyle = '#4a2c12'; g.fillRect(-L / 2 - Math.max(1, 0.6 * px), -Wd / 2 - Math.max(1, 0.6 * px), L + 2 * Math.max(1, 0.6 * px), Wd + 2 * Math.max(1, 0.6 * px));
    g.fillStyle = '#b57a3a'; g.fillRect(-L / 2, -Wd / 2, L, Wd);
    g.strokeStyle = 'rgba(74,44,18,.9)'; g.lineWidth = Math.max(0.6, 0.22 * px);
    const nP = Math.max(3, Math.min(14, Math.round(L / Math.max(1.8, 2.4 * px))));
    for (let i = 1; i < nP; i++) { const x = -L / 2 + (i / nP) * L; g.beginPath(); g.moveTo(x, -Wd / 2); g.lineTo(x, Wd / 2); g.stroke(); }
    g.strokeStyle = '#fde7c0'; g.lineWidth = Math.max(0.9, 0.34 * px);
    g.beginPath(); g.moveTo(-L / 2, -Wd / 2); g.lineTo(L / 2, -Wd / 2); g.moveTo(-L / 2, Wd / 2); g.lineTo(L / 2, Wd / 2); g.stroke();
    g.restore();
  }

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

export function drawMountainGlyph(g: CanvasRenderingContext2D, x: number, y: number, s: number) {
  g.save();
  g.translate(x, y);
  g.fillStyle = '#d6b27a';
  g.beginPath(); g.moveTo(-s * 1.05, s * 0.8); g.lineTo(-s * 0.35, -s * 0.55); g.lineTo(s * 0.2, s * 0.8); g.closePath(); g.fill();
  g.fillStyle = MOUNTAIN_COL;
  g.beginPath(); g.moveTo(-s * 0.1, s * 0.8); g.lineTo(s * 0.5, -s * 0.95); g.lineTo(s * 1.1, s * 0.8); g.closePath(); g.fill();
  g.fillStyle = '#fff7e0';
  g.beginPath(); g.moveTo(s * 0.5, -s * 0.95); g.lineTo(s * 0.72, -s * 0.38); g.lineTo(s * 0.5, -s * 0.5); g.lineTo(s * 0.3, -s * 0.38); g.closePath(); g.fill();
  g.restore();
}
/** a player campsite marker: ringed tent + flame */
export function drawCampGlyph(g: CanvasRenderingContext2D, x: number, y: number, s: number) {
  g.save();
  g.translate(x, y);
  g.fillStyle = 'rgba(30,14,4,.94)'; g.strokeStyle = '#fb923c'; g.lineWidth = Math.max(1, s * 0.2);
  g.beginPath(); g.arc(0, 0, s * 1.2, 0, Math.PI * 2); g.fill(); g.stroke();
  g.fillStyle = '#fcd34d';
  g.beginPath(); g.moveTo(0, -s * 0.75); g.lineTo(s * 0.8, s * 0.5); g.lineTo(-s * 0.8, s * 0.5); g.closePath(); g.fill();
  g.fillStyle = '#7c2d12';
  g.beginPath(); g.moveTo(0, -s * 0.05); g.lineTo(s * 0.26, s * 0.5); g.lineTo(-s * 0.26, s * 0.5); g.closePath(); g.fill();
  g.fillStyle = '#ff5a1f';
  g.beginPath(); g.arc(s * 0.95, s * 0.62, s * 0.3, 0, Math.PI * 2); g.fill();
  g.restore();
}
