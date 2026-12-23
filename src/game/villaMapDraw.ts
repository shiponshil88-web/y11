import type { VillaMapData, GasMapData } from './shared';

/** colour code shared by the minimap, the full map and the legend: teal = available, gold = owned */
export const VILLA_AVAIL = '#2dd4bf';
export const VILLA_OWNED = '#fbbf24';
export const villaColor = (owned: boolean) => (owned ? VILLA_OWNED : VILLA_AVAIL);

/**
 * PALM GROVE VILLAS on the maps. `drawVillaDistrict` runs in world space (the context is already transformed), `px` = world units per screen pixel.
 * The 25 villa markers themselves are dynamic (ownership) and are drawn by the callers with `drawVillaDot` / `drawVillaPin`.
 */
export function drawVillaDistrict(g: CanvasRenderingContext2D, m: VillaMapData, px: number, detail = true) {
  g.save();
  const [bx0, bz0, bx1, bz1] = m.bounds;
  g.fillStyle = '#0f2a1d';
  g.fillRect(bx0, bz0, bx1 - bx0, bz1 - bz0);
  g.strokeStyle = 'rgba(45,212,191,.7)'; g.lineWidth = Math.max(1.6 * px, 1.4);
  g.strokeRect(bx0, bz0, bx1 - bx0, bz1 - bz0);
  // lots + houses + driveway pads
  if (detail) {
    for (const v of m.villas) {
      g.fillStyle = 'rgba(20,64,45,.55)';
      g.fillRect(v.lot[0], v.lot[1], v.lot[2] - v.lot[0], v.lot[3] - v.lot[1]);
      g.fillStyle = '#d7dbe2';
      g.fillRect(v.house[0], v.house[1], v.house[2] - v.house[0], v.house[3] - v.house[1]);
      g.fillStyle = '#6b7280';
      g.fillRect(v.pad[0], v.pad[1], v.pad[2] - v.pad[0], v.pad[3] - v.pad[1]);
    }
  }
  // roads
  g.fillStyle = '#2f3b5e';
  for (const [x0, z0, x1, z1] of m.roads) g.fillRect(x0, z0, x1 - x0, z1 - z0);
  for (const [x, z, r] of m.discs) { g.beginPath(); g.arc(x, z, r, 0, Math.PI * 2); g.fill(); }
  g.fillStyle = '#14402d'; // roundabout island
  g.beginPath(); g.arc(m.discs[0][0], m.discs[0][1], 7.6, 0, Math.PI * 2); g.fill();
  // road centre lines
  g.strokeStyle = 'rgba(250,204,21,.5)'; g.lineWidth = Math.max(1 * px, 0.8);
  g.beginPath();
  for (const [x0, z0, x1, z1] of m.roads) {
    if (x1 - x0 < z1 - z0) { g.moveTo((x0 + x1) / 2, z0); g.lineTo((x0 + x1) / 2, z1); } else { g.moveTo(x0, (z0 + z1) / 2); g.lineTo(x1, (z0 + z1) / 2); }
  }
  g.stroke();
  // gateway
  g.fillStyle = '#e5e7eb';
  g.fillRect(m.gate.x - 15, m.gate.z - 1.6, 4, 3.2); g.fillRect(m.gate.x + 11, m.gate.z - 1.6, 4, 3.2);
  g.restore();
}

/** EDENFALL FUEL forecourt, canopy, pump islands and bays (world space) */
export function drawGasPlot(g: CanvasRenderingContext2D, m: GasMapData, px: number) {
  g.save();
  g.fillStyle = '#2d3550';
  g.fillRect(m.forecourt[0], m.forecourt[1], m.forecourt[2] - m.forecourt[0], m.forecourt[3] - m.forecourt[1]);
  g.fillStyle = 'rgba(16,185,129,.38)';
  g.fillRect(m.canopy[0], m.canopy[1], m.canopy[2] - m.canopy[0], m.canopy[3] - m.canopy[1]);
  g.fillStyle = '#34d399';
  for (const b of m.bays) g.fillRect(b.x - 0.35, b.z - 6, 0.7, 12);
  g.fillStyle = '#e5e7eb';
  for (const i of m.islands) g.fillRect(i[0], i[1], i[2] - i[0], i[3] - i[1]);
  g.fillStyle = '#cbd5e1';
  g.fillRect(m.store[0], m.store[1], m.store[2] - m.store[0], m.store[3] - m.store[1]);
  g.strokeStyle = '#10b981'; g.lineWidth = Math.max(1.8 * px, 1.4);
  g.strokeRect(m.canopy[0], m.canopy[1], m.canopy[2] - m.canopy[0], m.canopy[3] - m.canopy[1]);
  g.restore();
}

/** a tiny house glyph centred on (x, y) in screen space */
export function drawHouseGlyph(g: CanvasRenderingContext2D, x: number, y: number, s: number, color = VILLA_AVAIL) {
  g.save();
  g.translate(x, y);
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(-s, -s * 0.1); g.lineTo(0, -s * 0.95); g.lineTo(s, -s * 0.1); g.lineTo(s * 0.7, -s * 0.1); g.lineTo(s * 0.7, s * 0.8); g.lineTo(-s * 0.7, s * 0.8); g.lineTo(-s * 0.7, -s * 0.1);
  g.closePath(); g.fill();
  g.fillStyle = '#06141a';
  g.fillRect(-s * 0.18, s * 0.2, s * 0.36, s * 0.6);
  g.restore();
}

/** a fuel-pump glyph (green) */
export function drawPumpGlyph(g: CanvasRenderingContext2D, x: number, y: number, s: number, color = '#34d399') {
  g.save();
  g.translate(x, y);
  g.fillStyle = color;
  g.beginPath(); g.roundRect(-s * 0.7, -s * 0.9, s * 1.0, s * 1.8, s * 0.12); g.fill();
  g.fillStyle = '#04100d';
  g.fillRect(-s * 0.55, -s * 0.72, s * 0.7, s * 0.5);
  g.strokeStyle = color; g.lineWidth = Math.max(1, s * 0.16); g.lineCap = 'round';
  g.beginPath(); g.moveTo(s * 0.3, -s * 0.5); g.lineTo(s * 0.62, -s * 0.35); g.lineTo(s * 0.62, s * 0.35); g.stroke();
  g.fillStyle = color; g.fillRect(-s * 0.85, s * 0.8, s * 1.4, s * 0.16);
  g.restore();
}

/** screen-space villa dot used by the minimap radar: filled disc + (optionally) the "#07" tag */
export function drawVillaDot(g: CanvasRenderingContext2D, x: number, y: number, r: number, owned: boolean, tag?: string, fontPx = 8) {
  g.save();
  const c = villaColor(owned);
  g.shadowBlur = 0;
  g.fillStyle = 'rgba(6,12,24,.92)'; g.strokeStyle = c; g.lineWidth = Math.max(1.2, r * 0.28);
  g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); g.stroke();
  drawHouseGlyph(g, x, y - r * 0.02, r * 0.62, c);
  if (tag) {
    g.font = `800 ${fontPx}px Orbitron, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineJoin = 'round'; g.lineWidth = fontPx * 0.35; g.strokeStyle = 'rgba(8,12,24,.95)'; g.fillStyle = c;
    g.strokeText(tag, x, y + r + fontPx * 0.8); g.fillText(tag, x, y + r + fontPx * 0.8);
  }
  g.restore();
}
