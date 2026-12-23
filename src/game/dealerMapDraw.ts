import type { DealerMapData } from './shared';

/**
 * APEX MOTORS on the maps. `drawDealerPlot` runs in world space (the context is already transformed), `px` = world units per screen pixel.
 * `drawCarGlyph` / `drawCaveGlyph` are tiny screen-space pin icons used by the minimap rim pins and the full map.
 */
export function drawDealerPlot(g: CanvasRenderingContext2D, m: DealerMapData, px: number) {
  g.save();
  // forecourt + delivery bay
  g.fillStyle = '#2d3550';
  g.fillRect(m.x0 - 4, m.zF, m.x1 - m.x0 + 8, -14.5 - m.zF);
  g.fillStyle = 'rgba(255,176,32,.55)';
  g.fillRect(m.bay.x - 3.7, m.bay.z - 5.8, 7.4, 11.6);
  // showroom (concrete) + open entrance (cyan)
  g.fillStyle = '#c9ced8';
  g.fillRect(m.x0, m.zB, m.x1 - m.x0, m.zF - m.zB);
  g.fillStyle = '#ff7a1a';
  for (const p of m.pads) { g.beginPath(); g.arc(p.x, p.z, 3.9, 0, Math.PI * 2); g.fill(); }
  g.fillStyle = '#0b0e14';
  g.fillRect(m.desk.x - 3.2, m.desk.z - 1, 6.4, 2);
  g.fillStyle = '#22d3ee';
  g.fillRect(m.door.x - m.door.w / 2, m.zF - 2.2, m.door.w, 4.4);
  g.strokeStyle = '#ff7a1a'; g.lineWidth = Math.max(1.8 * px, 1.4);
  g.strokeRect(m.x0, m.zB, m.x1 - m.x0, m.zF - m.zB);
  g.restore();
}

/** a little sports-car glyph centred on (x, y) in screen space (orange) */
export function drawCarGlyph(g: CanvasRenderingContext2D, x: number, y: number, s: number, color = '#ff9a3c') {
  g.save();
  g.translate(x, y);
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(-s * 0.95, s * 0.25);
  g.lineTo(-s * 0.9, -s * 0.05);
  g.lineTo(-s * 0.45, -s * 0.1);
  g.lineTo(-s * 0.2, -s * 0.5);
  g.lineTo(s * 0.35, -s * 0.5);
  g.lineTo(s * 0.65, -s * 0.1);
  g.lineTo(s * 0.95, -s * 0.02);
  g.lineTo(s * 0.95, s * 0.25);
  g.closePath();
  g.fill();
  g.fillStyle = '#0b0e14';
  for (const wx of [-0.5, 0.5]) { g.beginPath(); g.arc(s * wx, s * 0.27, s * 0.22, 0, Math.PI * 2); g.fill(); }
  g.fillStyle = color;
  for (const wx of [-0.5, 0.5]) { g.beginPath(); g.arc(s * wx, s * 0.27, s * 0.09, 0, Math.PI * 2); g.fill(); }
  g.restore();
}

/** a pink crystal glyph (the beach cave) */
export function drawCrystalGlyph(g: CanvasRenderingContext2D, x: number, y: number, s: number) {
  g.save();
  g.translate(x, y);
  g.fillStyle = '#ffd1ec';
  g.beginPath(); g.moveTo(0, -s); g.lineTo(s * 0.55, -s * 0.2); g.lineTo(s * 0.3, s * 0.8); g.lineTo(-s * 0.3, s * 0.8); g.lineTo(-s * 0.55, -s * 0.2); g.closePath(); g.fill();
  g.fillStyle = '#ff5fb8';
  g.beginPath(); g.moveTo(0, -s); g.lineTo(s * 0.55, -s * 0.2); g.lineTo(0, s * 0.1); g.closePath(); g.fill();
  g.beginPath(); g.moveTo(0, s * 0.1); g.lineTo(s * 0.3, s * 0.8); g.lineTo(-s * 0.3, s * 0.8); g.closePath(); g.fillStyle = '#c0398f'; g.fill();
  g.restore();
}
