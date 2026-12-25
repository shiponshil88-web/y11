import { DESERT_MAP, DX0, DZ, PW, PLAZA_R, REST, CAMP, HUB, terrainH, restWorld, sstep } from './desertCore';
import { makeCanvas } from './math';

/** map drawing for the GULF DESERT: a hillshaded sand-dune image (built lazily from the real height field) + vector highway / rest stop / oasis */
export const DESERT_COL = '#fdba74';
export const CAMP_COL = '#fb923c';
export const DUNE_COL = '#fcd9a0';

const MX0 = 400, MX1 = DESERT_MAP.x1 + 70, MZ0 = -DZ - 60, MZ1 = DZ + 60, CELL = 10;
let img: { canvas: HTMLCanvasElement; x: number; z: number; w: number; h: number } | null = null;

/** shaded relief of the dune field (1 pixel = 10 m): crests glow, slip-faces fall into rust-red shadow */
export function desertImage() {
  if (img) return img;
  const W = Math.ceil((MX1 - MX0) / CELL), H = Math.ceil((MZ1 - MZ0) / CELL);
  const hs = new Float32Array((W + 2) * (H + 2));
  for (let j = 0; j < H + 2; j++) for (let i = 0; i < W + 2; i++) { const x = MX0 + (i - 1) * CELL, z = MZ0 + (j - 1) * CELL; hs[j * (W + 2) + i] = x < DX0 ? 0 : terrainH(x, z); }
  const c = makeCanvas(W, H), g = c.getContext('2d')!, id = g.createImageData(W, H), d = id.data;
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const x = MX0 + i * CELL;
      const k = (j + 1) * (W + 2) + i + 1, h = hs[k];
      const gx = (hs[k + 1] - hs[k - 1]) / (2 * CELL), gz = (hs[k + W + 2] - hs[k - W - 2]) / (2 * CELL);
      // sun from the north-west: slopes facing it are lit
      const shade = Math.max(0, Math.min(1, 0.58 + (-gx * 0.7 - gz * 0.7) * 3.2));
      const t = Math.min(1, h / 30);
      const r = (190 + 55 * shade + 12 * t) * (0.78 + 0.3 * shade), gg = (118 + 60 * shade + 14 * t) * (0.76 + 0.3 * shade), b = (66 + 44 * shade + 10 * t) * (0.72 + 0.32 * shade);
      const a = x < DX0 ? 0 : 255 * sstep(DX0, DX0 + 14, x);
      const o = (j * W + i) * 4;
      d[o] = Math.min(255, r); d[o + 1] = Math.min(255, gg); d[o + 2] = Math.min(255, b); d[o + 3] = a;
    }
  g.putImageData(id, 0, 0);
  return (img = { canvas: c, x: MX0, z: MZ0, w: W * CELL, h: H * CELL });
}

let hwPath: Path2D | null = null;
const hwyPath = () => {
  if (hwPath) return hwPath;
  hwPath = new Path2D();
  DESERT_MAP.highway.forEach(([x, z], i) => (i ? hwPath!.lineTo(x, z) : hwPath!.moveTo(x, z)));
  return hwPath;
};

/** vector layer in world coordinates: highway (casing + asphalt + centre dashes), turn-around, DESERT STOP lot + canopy, oasis valley + pond.  px = world metres per screen pixel */
export function drawDesertVector(g: CanvasRenderingContext2D, px: number) {
  g.save();
  g.lineJoin = 'round'; g.lineCap = 'butt';
  const hp = hwyPath();
  g.strokeStyle = '#3a2412'; g.lineWidth = PW * 2 + Math.max(4, 2.4 * px); g.stroke(hp);
  g.strokeStyle = '#59627a'; g.lineWidth = PW * 2; g.stroke(hp);
  g.strokeStyle = '#facc15'; g.lineWidth = Math.max(1.6, 1.2 * px); g.setLineDash([14 * px, 10 * px]); g.stroke(hp); g.setLineDash([]);
  const pl = DESERT_MAP.plaza;
  g.fillStyle = '#59627a'; g.strokeStyle = '#3a2412'; g.lineWidth = Math.max(3, 2 * px); g.beginPath(); g.arc(pl.x, pl.z, PLAZA_R, 0, Math.PI * 2); g.fill(); g.stroke();
  // DESERT STOP lot + canopy + store
  const quad = (a0: number, b0: number, a1: number, b1: number, fill: string) => {
    g.fillStyle = fill; g.beginPath();
    for (const [a, b] of [[a0, b0], [a1, b0], [a1, b1], [a0, b1]]) { const [x, z] = restWorld(a, b); g.lineTo(x, z); }
    g.closePath(); g.fill();
  };
  quad(REST.a0, PW, REST.a1, REST.b1, '#59627a');
  // DUNES 4X4 RENTALS yard + the six display bays
  g.fillStyle = '#a8713c'; g.fillRect(HUB.x0, HUB.z0, HUB.x1 - HUB.x0, HUB.z1 - HUB.z0);
  g.fillStyle = '#fdba74'; for (let i = 0; i < 6; i++) g.fillRect(653 + i * 11.4, 52, 4, 8);
  g.fillStyle = '#d9b98a'; g.fillRect(730, 37, 6, 6);
  quad(-52, 21, -12, 41, '#e8a34a'); quad(16, 58, 66, 74, '#e9d6a6');
  // oasis valley
  g.fillStyle = 'rgba(52,170,120,.30)'; g.strokeStyle = 'rgba(110,231,183,.8)'; g.lineWidth = Math.max(1.6, 1.4 * px);
  g.beginPath(); g.arc(CAMP.x, CAMP.z, 62, 0, Math.PI * 2); g.fill(); g.stroke();
  g.fillStyle = '#38bdf8'; g.beginPath(); g.arc(CAMP.pond.x, CAMP.pond.z, 10, 0, Math.PI * 2); g.fill();
  g.restore();
}

/* ------------------------------------------------------------------ glyphs (pin icons) */
export function drawDuneGlyph(g: CanvasRenderingContext2D, x: number, y: number, s: number) {
  g.save(); g.translate(x, y);
  g.fillStyle = '#fed7aa';
  g.beginPath(); g.moveTo(-s, s * 0.55); g.quadraticCurveTo(-s * 0.4, -s * 0.9, s * 0.1, -s * 0.5); g.quadraticCurveTo(s * 0.5, s * 0.1, s, s * 0.55); g.closePath(); g.fill();
  g.fillStyle = '#c2410c'; g.beginPath(); g.moveTo(s * 0.1, -s * 0.5); g.quadraticCurveTo(s * 0.5, s * 0.1, s, s * 0.55); g.lineTo(s * 0.2, s * 0.55); g.closePath(); g.fill();
  g.restore();
}
export function drawHighwayGlyph(g: CanvasRenderingContext2D, x: number, y: number, s: number) {
  g.save(); g.translate(x, y);
  g.fillStyle = '#fde68a'; g.beginPath(); g.moveTo(-s * 0.35, s); g.lineTo(-s * 0.12, -s); g.lineTo(s * 0.12, -s); g.lineTo(s * 0.35, s); g.closePath(); g.fill();
  g.strokeStyle = '#7c2d12'; g.lineWidth = s * 0.14; g.setLineDash([s * 0.35, s * 0.3]); g.beginPath(); g.moveTo(0, s); g.lineTo(0, -s); g.stroke();
  g.restore();
}
export function drawMajlisGlyph(g: CanvasRenderingContext2D, x: number, y: number, s: number) {
  g.save(); g.translate(x, y);
  g.fillStyle = '#fed7aa'; g.beginPath(); g.moveTo(-s, s * 0.8); g.lineTo(0, -s * 0.85); g.lineTo(s, s * 0.8); g.closePath(); g.fill();
  g.fillStyle = '#7c2d12'; g.beginPath(); g.moveTo(-s * 0.3, s * 0.8); g.lineTo(0, -s * 0.1); g.lineTo(s * 0.3, s * 0.8); g.closePath(); g.fill();
  g.fillStyle = '#fb923c'; g.beginPath(); g.arc(s * 0.85, s * 0.55, s * 0.22, 0, Math.PI * 2); g.fill();
  g.restore();
}
