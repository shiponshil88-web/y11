import type { MallMapData } from './shared';

/**
 * Draws the Edenfall Galleria plot (world coordinates) into a 2D context that is already transformed to world space.
 * `px` = world units per screen pixel (keeps strokes a constant on-screen width).
 */
export function drawMallPlot(g: CanvasRenderingContext2D, m: MallMapData, px: number) {
  g.save();
  // front plaza
  g.fillStyle = '#9a8a66';
  g.fillRect(m.x0, m.plazaZ0, m.x1 - m.x0, m.z0 - m.plazaZ0);
  // valet drive (curves off the avenue, past the doors, and back out)
  g.strokeStyle = '#59627f';
  g.lineWidth = m.driveHW * 2;
  g.lineCap = 'butt'; g.lineJoin = 'round';
  g.beginPath();
  m.drive.forEach(([x, z], i) => (i ? g.lineTo(x, z) : g.moveTo(x, z)));
  g.stroke();
  g.strokeStyle = 'rgba(251,191,36,.85)';
  g.lineWidth = Math.max(1.4 * px, 1.2);
  g.setLineDash([6, 5]);
  g.beginPath();
  m.drive.forEach(([x, z], i) => (i ? g.lineTo(x, z) : g.moveTo(x, z)));
  g.stroke();
  g.setLineDash([]);
  // building footprint (limestone) and solid shop blocks
  g.fillStyle = '#e6d9b8';
  g.fillRect(m.x0, m.z0, m.x1 - m.x0, m.z1 - m.z0);
  g.fillStyle = '#b4965a';
  for (const [x0, x1, z0, z1] of m.units) g.fillRect(x0, z0, x1 - x0, z1 - z0);
  // open atrium + fountain
  const [ax0, az0, ax1, az1] = m.atrium;
  g.fillStyle = '#fff8e2';
  g.fillRect(ax0, az0, ax1 - ax0, az1 - az0);
  g.fillStyle = '#4fc3f7';
  g.beginPath(); g.arc(m.fountain.x, m.fountain.z, m.fountain.r, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#fbbf24'; g.lineWidth = Math.max(1.2 * px, 1);
  g.beginPath(); g.arc(m.fountain.x, m.fountain.z, m.fountain.r + 3, 0, Math.PI * 2); g.stroke();
  // open doorways (cyan)
  g.fillStyle = '#22d3ee';
  for (const d of m.doors) {
    if (d.side === 'front') g.fillRect(d.x - d.w / 2, d.z - 2.2, d.w, 4.4);
    else g.fillRect(d.x - 2.2, d.z - d.w / 2, 4.4, d.w);
  }
  // outline
  g.strokeStyle = '#fbbf24'; g.lineWidth = Math.max(1.8 * px, 1.4);
  g.strokeRect(m.x0, m.z0, m.x1 - m.x0, m.z1 - m.z0);
  g.restore();
}

/** small shopping-bag glyph centred on (x, y) in screen space */
export function drawBag(g: CanvasRenderingContext2D, x: number, y: number, s: number, color = '#fbbf24') {
  g.save();
  g.translate(x, y);
  g.fillStyle = color; g.strokeStyle = color; g.lineWidth = Math.max(1, s * 0.12);
  g.fillRect(-s * 0.55, -s * 0.25, s * 1.1, s * 0.85);
  g.beginPath(); g.arc(0, -s * 0.25, s * 0.3, Math.PI, 0); g.stroke();
  g.restore();
}
