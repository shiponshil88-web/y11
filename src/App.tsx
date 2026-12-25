import { useCallback, useEffect, useRef, useState } from 'react';
import { startGame } from './game/engine';
import { bridge } from './game/shared';
import { NODES, nodeX, nodeZ, VILLAS, VD, GAS, VILLA_PRICE } from './game/config';
import { musicPlayer } from './game/music';
import { NATURE_MAP } from './game/route';
import { drawNatureBase, drawBridgeGlyph, drawPineGlyph, drawMountainGlyph, drawCampGlyph, BRIDGE_COL, FOREST_COL, MOUNTAIN_COL, TRAIL_COL, RIVER_COL, BRIDGE_WOOD } from './game/natureMapDraw';
import { OFFROAD_MAP } from './game/offroad';
import { DESERT_MAP, DX1 } from './game/desertCore';
import { desertImage, drawDesertVector, drawDuneGlyph, drawHighwayGlyph, drawMajlisGlyph, DESERT_COL, CAMP_COL, DUNE_COL } from './game/desertMapDraw';
import { RIVER_MAP } from './game/rivers';
import { drawMallPlot, drawBag } from './game/mallMapDraw';
import { drawDealerPlot, drawCarGlyph, drawCrystalGlyph } from './game/dealerMapDraw';
import { drawVillaDistrict, drawGasPlot, drawHouseGlyph, drawPumpGlyph, villaColor } from './game/villaMapDraw';
import { villaStore, villaTag } from './game/villaStore';
import DealerOverlay from './ui/DealerOverlay';
import VillaOverlay from './ui/VillaOverlay';
import RentalOverlay from './ui/RentalOverlay';
import RecoveryHud from './ui/RecoveryHud';

const Kbd = ({ children }: { children: React.ReactNode }) => (
  <kbd className="ml-1 px-1 rounded border border-cyan-400/40 text-cyan-300">{children}</kbd>
);

/* ------------------------------------------------------------------ full-screen interactive city map */
const AVE_LETTERS = 'ABCDEFG';
const CONN_Z_MAP = NATURE_MAP.bridge.z;
const SUF = ['ST', 'ND', 'RD'];

function MapOverlay({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const zoomLabel = useRef<HTMLSpanElement>(null);
  // view = world point at the screen centre + zoom multiplier relative to "whole city fits the screen"
  const view = useRef({ x: 0, z: 0, k: 1 });
  const api = useRef({ zoomBy: (_f: number) => {}, locate: () => {}, overview: () => {}, goTo: (_x: number, _z: number, _k: number) => {}, district: () => {}, bridgeView: () => {}, forestView: () => {}, desertView: () => {} });
  // villa selection (click a marker) + ownership refresh
  const [sel, setSel] = useState<number | null>(null);
  const selRef = useRef<number | null>(null);
  const [, bump] = useState(0);
  useEffect(() => villaStore.subscribe(() => bump((n) => n + 1)), []);

  useEffect(() => {
    const cv = ref.current!;
    const ctx = cv.getContext('2d')!;
    const map = bridge.map!;
    const bm = map.beach;
    const R = map.ringIn;
    let w = 0, h = 0, dpr = 1, raf = 0;
    // the overview frames the city AND the west beach / ocean (x = -800 .. R + 70)
    const WEST = 800, OV_X = (-WEST + (R + 70)) / 2;
    const fit = () => Math.min(w / (WEST + R + 70), h / (2 * (R + 70)));
    const K_MIN = 0.2, K_MAX = 18;

    view.current = { x: OV_X, z: 0, k: 1 };
    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth; h = window.innerHeight;
      cv.width = Math.floor(w * dpr); cv.height = Math.floor(h * dpr);
    };
    resize();
    window.addEventListener('resize', resize);

    // static layers as Path2D (world coordinates)
    const poly = (path: Path2D, pts: [number, number][]) => {
      pts.forEach(([x, z], i) => (i ? path.lineTo(x, z) : path.moveTo(x, z)));
      path.closePath();
    };
    const pBlocks = new Path2D(), pParks = new Path2D(), pMed = new Path2D(), pIsl = new Path2D(), pSlip = new Path2D(), pRoad = new Path2D();
    map.blocks.forEach((b, i) => poly(map.parks[i] ? pParks : pBlocks, b));
    map.medians.forEach((m) => poly(pMed, m));
    map.islands.forEach((m) => poly(pIsl, m));
    map.slips.forEach((sl) => sl.forEach(([x, z], i) => (i ? pSlip.lineTo(x, z) : pSlip.moveTo(x, z))));
    {
      const r2 = 38;
      pRoad.moveTo(-R + r2, -R); pRoad.lineTo(R - r2, -R); pRoad.quadraticCurveTo(R, -R, R, -R + r2);
      pRoad.lineTo(R, R - r2); pRoad.quadraticCurveTo(R, R, R - r2, R); pRoad.lineTo(-R + r2, R);
      pRoad.quadraticCurveTo(-R, R, -R, R - r2); pRoad.lineTo(-R, -R + r2); pRoad.quadraticCurveTo(-R, -R, -R + r2, -R);
      pRoad.closePath();
    }

    const clampView = () => {
      const v = view.current, lim = R + 120;
      v.x = Math.max(-2950, Math.min(DX1 + 200, v.x)); // ... west to the far-side pine island, east to the end of the DESERT HIGHWAY
      v.z = Math.max(-1500, Math.min(Math.max(lim, 1500), v.z)); // the villa district lies north of the ring, the dune field spans z = ±1400
      v.k = Math.max(K_MIN, Math.min(K_MAX, v.k));
    };
    const zoomAt = (factor: number, mx: number, my: number) => {
      const v = view.current, f = fit();
      const s0 = f * v.k;
      const wx = v.x + (mx - w / 2) / s0, wz = v.z + (my - h / 2) / s0;
      v.k = Math.max(K_MIN, Math.min(K_MAX, v.k * factor));
      const s1 = f * v.k;
      v.x = wx - (mx - w / 2) / s1; v.z = wz - (my - h / 2) / s1;
      clampView();
    };
    api.current = {
      zoomBy: (f) => zoomAt(f, w / 2, h / 2),
      locate: () => { view.current = { x: bridge.player.x, z: bridge.player.z, k: 4 }; clampView(); },
      overview: () => { view.current = { x: OV_X, z: 0, k: 1 }; },
      goTo: (x, z, k) => { view.current = { x, z, k }; clampView(); },
      district: () => { // frame the whole walled villa district
        const k = Math.min(w / (VD.x1 - VD.x0 + 80), h / (VD.zS - VD.zN + 120)) / fit();
        view.current = { x: 0, z: (VD.zN + VD.zS) / 2, k }; clampView();
      },
      bridgeView: () => { // the connector highway + the whole suspension bridge
        const k = Math.min(w / 1180, h / 420) / fit();
        view.current = { x: -905, z: CONN_Z_MAP, k }; clampView();
      },
      desertView: () => { // the whole Gulf desert: highway, dunes, rest stop and the camp oasis
        const k = Math.min(w / 3200, h / 2950) / fit();
        view.current = { x: 1980, z: 0, k }; clampView();
      },
      forestView: () => { // the far-side island with the pine forest highway
        const k = Math.min(w / 1560, h / 1240) / fit();
        view.current = { x: -2080, z: -300, k }; clampView();
      },
    };

    // --- mouse: drag to pan, wheel to zoom
    let drag: { id: number; x: number; y: number; sx: number; sy: number } | null = null;
    const toScr = (x: number, z: number): [number, number] => { const s = fit() * view.current.k; return [w / 2 + (x - view.current.x) * s, h / 2 + (z - view.current.z) * s]; };
    const pickVilla = (mx: number, my: number) => {
      if (!map.villas) return;
      const sc0 = fit() * view.current.k, pr = Math.max(6.5, Math.min(13, 2.2 * sc0 + 5));
      let best = -1, bd = pr * 1.6;
      for (const vl of map.villas.villas) {
        const [px0, py0] = toScr(vl.x, vl.z), d = Math.hypot(mx - px0, my - (py0 - pr * 1.3));
        if (d < bd) { bd = d; best = vl.id; }
      }
      if (best > 0) { selRef.current = best; setSel(best); }
    };
    const down = (e: PointerEvent) => { drag = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY }; cv.setPointerCapture(e.pointerId); cv.style.cursor = 'grabbing'; };
    const move = (e: PointerEvent) => {
      if (!drag || drag.id !== e.pointerId) return;
      const s = fit() * view.current.k;
      view.current.x -= (e.clientX - drag.x) / s;
      view.current.z -= (e.clientY - drag.y) / s;
      drag.x = e.clientX; drag.y = e.clientY;
      clampView();
    };
    const up = (e: PointerEvent) => {
      if (drag && drag.id === e.pointerId) {
        if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 6) pickVilla(e.clientX, e.clientY);
        drag = null; cv.style.cursor = 'grab';
      }
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomAt(Math.exp(-e.deltaY * 0.0016), e.clientX, e.clientY);
    };
    cv.addEventListener('pointerdown', down);
    cv.addEventListener('pointermove', move);
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('wheel', wheel, { passive: false });

    const label = (t: string, x: number, y: number, color: string, size = 11, align: CanvasTextAlign = 'center') => {
      ctx.font = `700 ${size}px Orbitron, sans-serif`;
      ctx.textAlign = align; ctx.textBaseline = 'middle';
      ctx.fillStyle = color;
      ctx.fillText(t, x, y);
    };

    const haloT = (t: string, x: number, y: number, col: string, size: number) => {
      ctx.save();
      ctx.lineJoin = 'round'; ctx.font = `800 ${size}px Orbitron, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = Math.max(3, size * 0.3); ctx.strokeStyle = 'rgba(6,10,22,.95)'; ctx.strokeText(t, x, y);
      ctx.fillStyle = col; ctx.fillText(t, x, y);
      ctx.restore();
    };

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      const v = view.current, sc = fit() * v.k, px = 1 / sc;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#050914';
      ctx.fillRect(0, 0, w, h);

      ctx.save();
      ctx.translate(w / 2, h / 2); ctx.scale(sc, sc); ctx.translate(-v.x, -v.z);
      // west beach + ocean
      if (bm) {
        const sea = ctx.createLinearGradient(-WEST - 100, 0, bm.shoreX, 0);
        sea.addColorStop(0, '#0a3560'); sea.addColorStop(0.7, '#0d6fa6'); sea.addColorStop(1, '#2bb6cf');
        ctx.fillStyle = sea;
        ctx.fillRect(-8000, -8000, 8000 + bm.shoreX, 16000);
        ctx.fillStyle = '#e6ccb2';
        ctx.fillRect(bm.shoreX, -700, bm.sandX0 - bm.shoreX, 1400);
        ctx.fillStyle = 'rgba(120,90,50,.18)'; ctx.fillRect(bm.shoreX, -700, 34, 1400);
        ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.fillRect(bm.shoreX - 3, -700, 5, 1400);
        ctx.fillStyle = '#8b5e34';
        ctx.fillRect(bm.pier.x1, -bm.pier.hw, bm.pier.x0 - bm.pier.x1, bm.pier.hw * 2);
        ctx.fillRect(bm.pier.headX1, -bm.pier.headHw, bm.pier.headX0 - bm.pier.headX1, bm.pier.headHw * 2);
        ctx.fillStyle = '#2f9e57';
        for (const [x, z] of bm.palms) { ctx.beginPath(); ctx.arc(x, z, 4.2, 0, Math.PI * 2); ctx.fill(); }
        for (const u of bm.umbrellas) { ctx.fillStyle = u.c; ctx.beginPath(); ctx.arc(u.x, u.z, 3.6, 0, Math.PI * 2); ctx.fill(); }
      }
      // NATURE EXPANSION: pine island, forest highway, connector + suspension bridge
      drawNatureBase(ctx, px);
      // GULF DESERT: hillshaded sand dunes + the 4-lane highway, rest stop and camp oasis valley
      { const di = desertImage(); ctx.drawImage(di.canvas, di.x, di.z, di.w, di.h); drawDesertVector(ctx, px); }
      // road network
      ctx.fillStyle = '#2a3552'; ctx.fill(pRoad);
      // avenue centre lines
      ctx.strokeStyle = 'rgba(250,204,21,.28)'; ctx.lineWidth = Math.max(1, 1.2) * px;
      ctx.setLineDash([10 * px, 8 * px]);
      ctx.beginPath();
      for (let i = 0; i < NODES; i++) {
        ctx.moveTo(nodeX(i), -R); ctx.lineTo(nodeX(i), R);
        ctx.moveTo(-R, nodeZ(i)); ctx.lineTo(R, nodeZ(i));
      }
      ctx.stroke();
      ctx.setLineDash([]);
      // blocks / parks
      ctx.fillStyle = '#0d1528'; ctx.fill(pBlocks);
      ctx.fillStyle = '#14402d'; ctx.fill(pParks);
      ctx.strokeStyle = 'rgba(80,200,255,.6)'; ctx.lineWidth = 1.6 * px;
      ctx.stroke(pBlocks); ctx.stroke(pParks);
      ctx.fillStyle = '#4b5d8f'; ctx.fill(pMed);
      ctx.fillStyle = '#33406b'; ctx.fill(pIsl);
      ctx.strokeStyle = 'rgba(80,200,255,.45)'; ctx.lineWidth = 1 * px; ctx.stroke(pIsl);
      // slip roads
      ctx.strokeStyle = 'rgba(251,191,36,.9)';
      ctx.lineWidth = Math.max(2.4 * px, 3.8);
      ctx.lineCap = 'round';
      ctx.stroke(pSlip);
      // Edenfall Galleria luxury mall plot
      if (map.mall) drawMallPlot(ctx, map.mall, px);
      if (map.dealer) drawDealerPlot(ctx, map.dealer, px);
      // EDENFALL FUEL forecourt + the PALM GROVE VILLAS district roads / lots / parkway
      if (map.gas) drawGasPlot(ctx, map.gas, px);
      if (map.villas) drawVillaDistrict(ctx, map.villas, px);
      ctx.restore();

      const toX = (x: number) => w / 2 + (x - v.x) * sc;
      const toY = (z: number) => h / 2 + (z - v.z) * sc;

      // pinned avenue / street names
      for (let i = 0; i < NODES; i++) {
        const sx = toX(nodeX(i)), sy = toY(nodeZ(i));
        if (sx > 20 && sx < w - 20) {
          label(`AVE ${AVE_LETTERS[i]}`, sx, 86, 'rgba(165,243,252,.9)');
          label(`AVE ${AVE_LETTERS[i]}`, sx, h - 86, 'rgba(165,243,252,.5)', 10);
        }
        if (sy > 90 && sy < h - 90) {
          label(`${i + 1}${SUF[i] || 'TH'} ST`, 18, sy, 'rgba(165,243,252,.9)', 11, 'left');
          label(`${i + 1}${SUF[i] || 'TH'} ST`, w - 18, sy, 'rgba(165,243,252,.5)', 10, 'right');
        }
      }

      // beach / ocean / pier names
      if (bm) {
        const lx = toX((bm.sandX0 + bm.shoreX) / 2);
        for (const zz of [-330, 0, 330]) label('WEST BEACH', lx, toY(zz === 0 ? -80 : zz), 'rgba(70,45,20,.85)', 12);
        label('☀ SUNSET EDGE', lx, toY(-110), 'rgba(120,70,20,.8)', 9);
        label('OCEAN', toX(-700), toY(-250), 'rgba(190,235,255,.9)', 16);
        label('OCEAN', toX(-700), toY(250), 'rgba(190,235,255,.9)', 16);
        label('SUNSET PIER', toX((bm.pier.x0 + bm.pier.x1) / 2), toY(-18), '#fff3d6', 10);
      }

      // EDENFALL GALLERIA labels (scale with zoom)
      if (map.mall) {
        const ml = map.mall;
        const mx = toX((ml.x0 + ml.x1) / 2), my = toY((ml.z0 + ml.z1) / 2);
        const wpx = (ml.x1 - ml.x0) * sc;
        const fs = Math.max(9, Math.min(26, wpx / 9.5));
        ctx.save();
        ctx.lineJoin = 'round';
        const halo = (t: string, x: number, y: number, col: string, size: number) => {
          ctx.font = `800 ${size}px Orbitron, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.lineWidth = Math.max(3, size * 0.28); ctx.strokeStyle = 'rgba(6,10,22,.95)'; ctx.strokeText(t, x, y);
          ctx.fillStyle = col; ctx.fillText(t, x, y);
        };
        const pulse = 0.5 + 0.5 * Math.sin(now / 420);
        // gold callout pin
        const pr = Math.max(9, fs * 0.9);
        ctx.fillStyle = 'rgba(8,12,24,.88)'; ctx.strokeStyle = `rgba(251,191,36,${0.7 + 0.3 * pulse})`; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(mx, my - fs * 1.9, pr, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        drawBag(ctx, mx, my - fs * 1.9, pr * 0.95);
        if (wpx > 70) {
          halo('EDENFALL GALLERIA', mx, my - fs * 0.35, '#fde68a', fs);
          halo('LUXURY MALL · VALET · ATRIUM', mx, my + fs * 0.75, '#fff1c2', Math.max(7, fs * 0.5));
        } else {
          halo('EDENFALL', mx, my - fs * 0.2, '#fde68a', fs);
          halo('GALLERIA', mx, my + fs * 0.9, '#fde68a', fs);
        }
        if (v.k >= 2.6) {
          halo('VALET DROP-OFF', toX(100), toY(ml.plazaZ0 - 5 - 0), '#fff1c2', Math.max(8, fs * 0.55));
          halo('ATRIUM FOUNTAIN', toX(ml.fountain.x), toY(ml.fountain.z + ml.fountain.r + 6), '#0b3a52', Math.max(8, fs * 0.5));
          halo('MAIN ENTRANCE', toX(100), toY(ml.z0 - 4.5), '#67e8f9', Math.max(7, fs * 0.45));
        }
        ctx.restore();
      }

      // APEX MOTORS pin (luxury car dealership)
      if (map.dealer) {
        const dm = map.dealer;
        const dx = toX(dm.pin.x), dy = toY(dm.zF + 6);
        const pulse = 0.5 + 0.5 * Math.sin(now / 400);
        const pr = Math.max(8, Math.min(15, 2.8 * sc + 6));
        ctx.save();
        ctx.shadowColor = '#ff7a1a'; ctx.shadowBlur = 12;
        ctx.fillStyle = 'rgba(30,12,4,.92)'; ctx.strokeStyle = `rgba(255,140,50,${0.7 + 0.3 * pulse})`; ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.arc(dx, dy - pr * 1.9, pr, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#ff9a3c';
        ctx.beginPath(); ctx.moveTo(dx - pr * 0.55, dy - pr * 1.55); ctx.lineTo(dx + pr * 0.55, dy - pr * 1.55); ctx.lineTo(dx, dy - pr * 0.2); ctx.closePath(); ctx.fill();
        drawCarGlyph(ctx, dx, dy - pr * 1.9, pr * 0.78);
        ctx.restore();
        ctx.save();
        ctx.lineJoin = 'round';
        const fs3 = Math.max(9, Math.min(17, 2.6 * sc + 5));
        ctx.font = `800 ${fs3}px Orbitron, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(6,10,22,.95)'; ctx.strokeText('APEX MOTORS', dx, dy + 12); ctx.fillStyle = '#ffc08a'; ctx.fillText('APEX MOTORS', dx, dy + 12);
        if (v.k >= 2.0) {
          ctx.font = `700 ${Math.max(8, fs3 * 0.6)}px Orbitron, sans-serif`;
          ctx.lineWidth = 3; ctx.strokeText('LUXURY CARS · 200–400 CC', dx, dy + 12 + fs3 * 1.1);
          ctx.fillStyle = '#ffe3c9'; ctx.fillText('LUXURY CARS · 200–400 CC', dx, dy + 12 + fs3 * 1.1);
        }
        if (v.k >= 3.0) {
          ctx.font = `700 ${Math.max(8, fs3 * 0.55)}px Orbitron, sans-serif`;
          ctx.fillStyle = '#ffd9ae'; ctx.lineWidth = 3;
          ctx.strokeText('DELIVERY BAY', toX(dm.bay.x), toY(dm.bay.z)); ctx.fillText('DELIVERY BAY', toX(dm.bay.x), toY(dm.bay.z));
          ctx.fillStyle = '#9fe7ff'; ctx.strokeText('OPEN ENTRANCE', toX(dm.door.x), toY(dm.zF + 5)); ctx.fillText('OPEN ENTRANCE', toX(dm.door.x), toY(dm.zF + 5));
        }
        ctx.restore();
      }

      // BONNIE'S PUH · beach crystal cave pin, at its exact mouth coordinates (x -480, z 462)
      if (map.cave) {
        const cx = toX(map.cave.x), cy = toY(map.cave.z);
        const pulse = 0.5 + 0.5 * Math.sin(now / 380);
        const pr = Math.max(8, Math.min(15, 2.8 * sc + 6));
        ctx.save();
        ctx.shadowColor = '#ff2fa0'; ctx.shadowBlur = 12;
        ctx.fillStyle = 'rgba(40,6,30,.92)'; ctx.strokeStyle = `rgba(255,110,200,${0.7 + 0.3 * pulse})`; ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.arc(cx, cy - pr * 1.9, pr, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#ff7ac8';
        ctx.beginPath(); ctx.moveTo(cx - pr * 0.55, cy - pr * 1.55); ctx.lineTo(cx + pr * 0.55, cy - pr * 1.55); ctx.lineTo(cx, cy - pr * 0.2); ctx.closePath(); ctx.fill();
        drawCrystalGlyph(ctx, cx, cy - pr * 1.9, pr * 0.62);
        ctx.restore();
        ctx.save();
        ctx.lineJoin = 'round';
        const fs2 = Math.max(9, Math.min(15, 2.4 * sc + 5));
        ctx.font = `800 ${fs2}px Orbitron, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(6,10,22,.95)'; ctx.strokeText("BONNIE'S PUH", cx, cy + 12);
        ctx.fillStyle = '#ffb3e1'; ctx.fillText("BONNIE'S PUH", cx, cy + 12);
        ctx.font = `700 ${Math.max(8, fs2 * 0.62)}px Orbitron, sans-serif`;
        ctx.lineWidth = 3; ctx.strokeText('BEACH CRYSTAL CAVE', cx, cy + 12 + fs2 * 1.1);
        ctx.fillStyle = '#ffe1f3'; ctx.fillText('BEACH CRYSTAL CAVE', cx, cy + 12 + fs2 * 1.1);
        if (v.k >= 2.2) {
          ctx.strokeText('PICKAXE MINING +10 CC · X -480 Z 462', cx, cy + 12 + fs2 * 2.2);
          ctx.fillText('PICKAXE MINING +10 CC · X -480 Z 462', cx, cy + 12 + fs2 * 2.2);
        }
        ctx.restore();
      }

      // SUSPENSION BRIDGE + PINE FOREST HIGHWAY: pins and names
      {
        const NP = NATURE_MAP.pins;
        const natPin = (wx: number, wz: number, name: string, sub: string, edge: string, fill: string, text: string, glyph: (x: number, y: number, s: number) => void) => {
          const gx = toX(wx), gy = toY(wz);
          if (gx < -60 || gx > w + 60 || gy < -60 || gy > h + 60) return;
          const pr = Math.max(8, Math.min(15, 2.8 * sc + 6)), pulse = 0.5 + 0.5 * Math.sin(now / 430);
          ctx.save();
          ctx.shadowColor = edge; ctx.shadowBlur = 12;
          ctx.fillStyle = fill; ctx.strokeStyle = edge; ctx.lineWidth = 2.2; ctx.globalAlpha = 0.75 + 0.25 * pulse;
          ctx.beginPath(); ctx.arc(gx, gy - pr * 1.9, pr, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          ctx.globalAlpha = 1; ctx.shadowBlur = 0; ctx.fillStyle = edge;
          ctx.beginPath(); ctx.moveTo(gx - pr * 0.55, gy - pr * 1.55); ctx.lineTo(gx + pr * 0.55, gy - pr * 1.55); ctx.lineTo(gx, gy - pr * 0.2); ctx.closePath(); ctx.fill();
          glyph(gx, gy - pr * 1.9, pr * 0.58);
          ctx.restore();
          const fs = Math.max(9, Math.min(15, 2.4 * sc + 5));
          haloT(name, gx, gy + 12, text, fs);
          if (v.k >= 1.1) haloT(sub, gx, gy + 12 + fs * 1.15, '#e2e8f0', Math.max(8, fs * 0.6));
        };
        natPin(NP.bridge.x, NP.bridge.z, NP.bridge.name, '1 KM SPAN · TWIN CREAM TOWERS · CONNECTOR HWY', '#fbbf24', 'rgba(30,22,6,.92)', BRIDGE_COL, (x, y, s) => drawBridgeGlyph(ctx, x, y, s));
        natPin(NP.forest.x, NP.forest.z, NP.forest.name, 'DENSE PINES · 2 LANES · CHEVRON CURVES', '#10b981', 'rgba(4,26,16,.92)', FOREST_COL, (x, y, s) => drawPineGlyph(ctx, x, y, s));
        const fsI = Math.max(11, Math.min(26, 1.9 * sc + 8));
        haloT('PINE FOREST ISLAND', toX(-2130), toY(-640), '#86efac', fsI);
        if (v.k >= 1.4) haloT('CONNECTOR HIGHWAY', toX(-470), toY(-236), '#fde68a', Math.max(8, fsI * 0.5));
        if (v.k >= 1.4) haloT('SUSPENSION BRIDGE ▸', toX(-1100), toY(-246), '#fde68a', Math.max(8, fsI * 0.55));
        // OFF-ROAD EXPANSION: mountain switchbacks, dirt trails, trailhead gaps, summit lookout
        const O = OFFROAD_MAP;
        natPin(O.pin.x, O.pin.z, O.pin.name, '9 HAIRPINS · SCENIC TURNOUTS · SUMMIT LOOKOUT', '#f59e0b', 'rgba(32,20,6,.92)', MOUNTAIN_COL, (x, y, s) => drawMountainGlyph(ctx, x, y, s));
        haloT('MOUNTAIN RANGE', toX(O.mountain.cx), toY(O.mountain.peakZ - 40), '#fde68a', fsI * 0.8);
        if (v.k >= 1.2) for (const t of O.trails) { if (t.id === 'X2' || t.id === 'L') continue; const m = t.path[Math.floor(t.path.length / 2)]; haloT(t.name, toX(m[0]), toY(m[1]), TRAIL_COL, Math.max(8, fsI * 0.5)); }
        if (v.k >= 1.2) { const m = O.trails[4].path[Math.floor(O.trails[4].path.length / 2)]; haloT('SUMMIT LINK TRAIL', toX(m[0]), toY(m[1]), TRAIL_COL, Math.max(8, fsI * 0.45)); }
        // winding mountain rivers + rustic timber bridges
        for (const r of RIVER_MAP.rivers) { const m = r.path[Math.floor(r.path.length * 0.62)]; haloT(r.name, toX(m[0]) + 26, toY(m[1]), RIVER_COL, Math.max(9, fsI * 0.55)); }
        if (v.k >= 1.5) for (const b of RIVER_MAP.bridges) haloT(`🌉 ${b.name}`, toX(b.x), toY(b.z) + (b.id % 2 ? -14 : 17), BRIDGE_WOOD, Math.max(7, fsI * 0.38));
        if (v.k >= 2) for (const g of O.gaps) haloT(`TRAILHEAD ${g.id}`, toX(g.x), toY(g.z) + (g.id % 2 ? -11 : 12), '#fdba74', Math.max(7, fsI * 0.4));
        if (v.k >= 1.6) haloT('SUMMIT LOOKOUT', toX(O.summit.x), toY(O.summit.z) - 18, '#fde68a', Math.max(8, fsI * 0.5));
        // the player's campsites (G key)
        bridge.camps.forEach((cp, i) => {
          const cx = toX(cp.x), cy = toY(cp.z);
          const pr = Math.max(7, Math.min(13, 2.4 * sc + 5)), pulse = 0.5 + 0.5 * Math.sin(now / 300);
          ctx.save();
          ctx.shadowColor = '#fb923c'; ctx.shadowBlur = 10 + 8 * pulse;
          drawCampGlyph(ctx, cx, cy, pr);
          ctx.restore();
          haloT(`CAMP ${i + 1}`, cx, cy + pr * 2.0, '#fdba74', Math.max(8, Math.min(13, 1.6 * sc + 6)));
        });
        // DESERT HIGHWAY · SAND DUNES · DESERT CAMP: pins, region names, road signs, your desert camps
        {
          const DM = DESERT_MAP;
          haloT('GULF DESERT', toX(2050), toY(-1060), '#fdba74', fsI * 1.1);
          haloT('DESERT HIGHWAY ▸', toX(1180), toY(-70), '#fde68a', Math.max(9, fsI * 0.6));
          natPin(DM.pin.x, DM.pin.z, DM.pin.name, DM.pin.sub, '#fbbf24', 'rgba(40,24,6,.92)', DESERT_COL, (x, y, s) => drawHighwayGlyph(ctx, x, y, s));
          natPin(DM.rental.x, DM.rental.z, DM.rental.name, DM.rental.sub, '#fb923c', 'rgba(48,20,4,.92)', '#fdba74', (x, y, s) => { ctx.fillStyle = '#fdba74'; ctx.font = `900 ${s * 1.1}px Orbitron, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('4X4', x, y); });
          natPin(DM.rest.x, DM.rest.z, DM.rest.name, DM.rest.sub, '#10b981', 'rgba(4,28,20,.92)', '#a7f3d0', (x, y, s) => drawPumpGlyph(ctx, x, y, s));
          natPin(DM.camp.x, DM.camp.z, DM.camp.name, DM.camp.sub, CAMP_COL, 'rgba(40,18,4,.92)', '#fed7aa', (x, y, s) => drawMajlisGlyph(ctx, x, y, s));
          for (const dn of DM.dunes) natPin(dn.x, dn.z, dn.name, dn.sub, '#f59e0b', 'rgba(40,24,6,.92)', DUNE_COL, (x, y, s) => drawDuneGlyph(ctx, x, y, s));
          if (v.k >= 1.2) for (const sg of DM.signs) haloT(sg.text, toX(sg.x), toY(sg.z) + 18, '#bbf7d0', Math.max(7, fsI * 0.42));
          bridge.desertCamps.forEach((cp, i) => {
            const cx = toX(cp.x), cy = toY(cp.z), pr = Math.max(7, Math.min(13, 2.4 * sc + 5)), pulse = 0.5 + 0.5 * Math.sin(now / 300);
            ctx.save(); ctx.shadowColor = '#fb923c'; ctx.shadowBlur = 10 + 8 * pulse; drawCampGlyph(ctx, cx, cy, pr); ctx.restore();
            haloT(`DESERT CAMP ${i + 1}`, cx, cy + pr * 2.0, '#fdba74', Math.max(8, Math.min(13, 1.6 * sc + 6)));
          });
        }
      }

      // EDENFALL FUEL pin
      if (map.gas) {
        const gp = map.gas.pin, gx = toX(gp.x), gy = toY(map.gas.canopy[3] + 1);
        const pulse = 0.5 + 0.5 * Math.sin(now / 430);
        const pr = Math.max(8, Math.min(15, 2.8 * sc + 6));
        ctx.save();
        ctx.shadowColor = '#10b981'; ctx.shadowBlur = 12;
        ctx.fillStyle = 'rgba(4,28,20,.92)'; ctx.strokeStyle = `rgba(52,211,153,${0.7 + 0.3 * pulse})`; ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.arc(gx, gy - pr * 1.9, pr, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#34d399';
        ctx.beginPath(); ctx.moveTo(gx - pr * 0.55, gy - pr * 1.55); ctx.lineTo(gx + pr * 0.55, gy - pr * 1.55); ctx.lineTo(gx, gy - pr * 0.2); ctx.closePath(); ctx.fill();
        drawPumpGlyph(ctx, gx, gy - pr * 1.9, pr * 0.58);
        ctx.restore();
        const fs4 = Math.max(9, Math.min(15, 2.4 * sc + 5));
        haloT(GAS.name, gx, gy + 12, '#a7f3d0', fs4);
        if (v.k >= 2) haloT('20 CC — FULL TANK · 10 SEC', gx, gy + 12 + fs4 * 1.15, '#fde68a', Math.max(8, fs4 * 0.6));
      }

      // PALM GROVE VILLAS: district banner + the 25 colour-coded villa markers
      if (map.villas) {
        const vm = map.villas, sc1 = sc;
        const fsV = Math.max(10, Math.min(20, 1.6 * sc1 + 6));
        haloT(VD.name, toX(0), toY(VD.zS - 22), '#99f6e4', fsV);
        if (v.k >= 1.2) haloT(`25 LUXURY VILLAS · ${VILLA_PRICE} CC EACH`, toX(0), toY(VD.zS - 22) + fsV * 1.2, '#fde68a', Math.max(8, fsV * 0.55));
        if (v.k >= 2.2) { haloT('VILLA PARKWAY', toX(0), toY(-470), '#c7d2fe', Math.max(8, fsV * 0.6)); haloT('ROUNDABOUT', toX(0), toY(VD.round.z), '#c7d2fe', Math.max(7, fsV * 0.5)); }
        const pr = Math.max(6.5, Math.min(13, 2.2 * sc1 + 5));
        for (const vl of vm.villas) {
          const x = toX(vl.x), y = toY(vl.z);
          if (x < -30 || x > w + 30 || y < -30 || y > h + 40) continue;
          const owned = villaStore.owns(vl.id), col = villaColor(owned), isSel = selRef.current === vl.id;
          ctx.save();
          ctx.shadowColor = col; ctx.shadowBlur = isSel ? 18 : 8;
          ctx.fillStyle = 'rgba(6,12,24,.94)'; ctx.strokeStyle = col; ctx.lineWidth = isSel ? 3.4 : 2;
          ctx.beginPath(); ctx.arc(x, y - pr * 1.3, pr, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          ctx.shadowBlur = 0;
          ctx.fillStyle = col;
          ctx.beginPath(); ctx.moveTo(x - pr * 0.4, y - pr * 0.45); ctx.lineTo(x + pr * 0.4, y - pr * 0.45); ctx.lineTo(x, y); ctx.closePath(); ctx.fill();
          drawHouseGlyph(ctx, x, y - pr * 1.3, pr * 0.6, col);
          ctx.restore();
          if (sc1 > 0.5 || isSel) {
            const tag = '#' + String(vl.id).padStart(2, '0');
            haloT(tag, x, y + 8, col, Math.max(8, Math.min(12, 1.2 * sc1 + 6)));
            if (sc1 > 1.5) haloT(owned ? 'OWNED' : `${VILLA_PRICE} CC`, x, y + 8 + Math.max(8, Math.min(12, 1.2 * sc1 + 6)) * 1.15, owned ? '#fde68a' : '#cbd5e1', Math.max(7, Math.min(10, 1 * sc1 + 5)));
          }
        }
        if (toY(VD.zS) < 40) haloT('▲ NORTH · PALM GROVE VILLAS — use the VILLA DISTRICT button', w / 2, 118, '#99f6e4', 11);
      }

      // traffic
      for (const c of bridge.cars) {
        if (!c.alive) continue;
        const sx = toX(c.x), sy = toY(c.z);
        if (sx < -20 || sx > w + 20 || sy < -20 || sy > h + 20) continue;
        const L = Math.max(c.truck ? 4.6 : 3.4, (c.truck ? 7 : 4.6) * sc), Wd = Math.max(2.4, (c.truck ? 2.6 : 2) * sc);
        ctx.save();
        ctx.translate(sx, sy); ctx.rotate(-c.yaw);
        ctx.fillStyle = c.slipping ? '#fbbf24' : c.truck ? '#e2e8f0' : '#fb7185';
        ctx.shadowColor = ctx.fillStyle; ctx.shadowBlur = 6;
        ctx.fillRect(-Wd / 2, -L / 2, Wd, L);
        ctx.restore();
      }

      // pedestrians (NPCs): visible once you zoom in, or whenever you are walking
      if (bridge.player.onFoot || v.k >= 2.5) {
        ctx.fillStyle = 'rgba(190,255,170,.9)';
        const r = Math.max(1.6, Math.min(3.2, 0.7 * sc));
        for (const q of bridge.peds) {
          const sx = toX(q.x), sy = toY(q.z);
          if (sx < -10 || sx > w + 10 || sy < -10 || sy > h + 10) continue;
          ctx.fillRect(sx - r, sy - r, r * 2, r * 2);
        }
      }

      // parked car (only drawn as its own marker while you are on foot)
      if (bridge.player.onFoot) {
        const c = bridge.car, sx = toX(c.x), sy = toY(c.z);
        const L = Math.max(7, 4.6 * sc), Wd = Math.max(4, 2 * sc);
        ctx.save();
        ctx.translate(sx, sy); ctx.rotate(-c.yaw);
        ctx.fillStyle = '#ff2bd6'; ctx.shadowColor = '#ff2bd6'; ctx.shadowBlur = 12;
        ctx.fillRect(-Wd / 2, -L / 2, Wd, L);
        ctx.restore();
        label('YOUR CAR', sx, sy + L / 2 + 12, '#f9a8d4', 10);
      }

      // player (car arrow, or a walking dot with a view cone)
      {
        const p = bridge.player, sx = toX(p.x), sy = toY(p.z);
        const z = Math.max(9, Math.min(17, 2.6 * sc));
        const pulse = 0.5 + 0.5 * Math.sin(now * 0.005);
        ctx.save();
        ctx.translate(sx, sy);
        ctx.strokeStyle = `rgba(34,211,238,${0.55 - pulse * 0.4})`; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(0, 0, z * (1.4 + pulse * 1.3), 0, Math.PI * 2); ctx.stroke();
        ctx.rotate(-p.yaw);
        ctx.fillStyle = '#22d3ee'; ctx.shadowColor = '#22d3ee'; ctx.shadowBlur = 14;
        if (p.onFoot) {
          const cone = ctx.createRadialGradient(0, 0, 0, 0, 0, z * 3.2);
          cone.addColorStop(0, 'rgba(34,211,238,.5)'); cone.addColorStop(1, 'rgba(34,211,238,0)');
          ctx.save(); ctx.shadowBlur = 0; ctx.fillStyle = cone;
          ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, z * 3.2, -Math.PI / 2 - 0.62, -Math.PI / 2 + 0.62); ctx.closePath(); ctx.fill();
          ctx.restore();
          ctx.beginPath(); ctx.arc(0, 0, z * 0.5, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.moveTo(0, -z); ctx.lineTo(z * 0.7, z * 0.8); ctx.lineTo(0, z * 0.38); ctx.lineTo(-z * 0.7, z * 0.8);
          ctx.closePath(); ctx.fill();
        }
        ctx.restore();
        label(p.onFoot ? 'YOU (ON FOOT)' : 'YOU', sx, sy + z * 1.9 + 8, '#67e8f9', 10);
      }

      if (zoomLabel.current) zoomLabel.current.textContent = `${Math.round(v.k * 100)}%`;
    };
    raf = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      cv.removeEventListener('pointerdown', down);
      cv.removeEventListener('pointermove', move);
      cv.removeEventListener('pointerup', up);
      cv.removeEventListener('pointercancel', up);
      cv.removeEventListener('wheel', wheel);
    };
  }, []);

  const btn = 'glass px-3 py-1.5 text-xs font-bold text-cyan-200 hover:border-cyan-300/80 hover:text-white transition-colors cursor-pointer';
  return (
    <div className="hud fixed inset-0 z-30 select-none text-cyan-50">
      <canvas ref={ref} className="absolute inset-0 h-full w-full touch-none" style={{ cursor: 'grab' }} />
      <div className="vignette-map pointer-events-none absolute inset-0" />

      {/* header */}
      <div className="pointer-events-none absolute left-0 right-0 top-0 flex items-start justify-between gap-4 p-4 sm:p-6">
        <div>
          <div className="text-xl font-black tracking-widest text-cyan-300 sm:text-2xl">CITY MAP</div>
          <div className="text-[10px] text-fuchsia-300 opacity-90 sm:text-xs">EDENFALL METROPOLIS // 4 × 4 GRID · 16 PLOTS · EDENFALL GALLERIA MALL · WEST BEACH &amp; OCEAN · SUSPENSION BRIDGE · PINE FOREST HIGHWAY · BONNIE'S PUH CRYSTAL CAVE · APEX MOTORS · PALM GROVE VILLAS · EDENFALL FUEL · DESERT HIGHWAY · SAND DUNES · DESERT CAMP</div>
        </div>
        <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-2">
          <button className={btn} onClick={() => api.current.zoomBy(1 / 1.5)} title="Zoom out">−</button>
          <span className="glass min-w-[58px] px-3 py-1.5 text-center text-xs font-bold text-white"><span ref={zoomLabel}>100%</span></span>
          <button className={btn} onClick={() => api.current.zoomBy(1.5)} title="Zoom in">+</button>
          <button className={btn} onClick={() => api.current.locate()} title="Centre on yourself">⌖ FIND ME</button>
          <button className={btn} onClick={() => api.current.overview()} title="Show the whole city">FULL CITY</button>
          <button className={btn + ' !text-teal-200'} onClick={() => api.current.district()} title="Show the 25-villa district (north of the city)">⌂ VILLA DISTRICT</button>
          <button className={btn + ' !text-amber-200'} onClick={() => api.current.bridgeView()} title="Show the connector highway and the suspension bridge">🌉 BRIDGE</button>
          <button className={btn + ' !text-green-300'} onClick={() => api.current.forestView()} title="Show the pine forest highway on the far-side island">🌲 PINE FOREST</button>
          <button className={btn + ' !text-orange-300'} onClick={() => api.current.desertView()} title="Show the Desert Highway, sand dunes, rest stop and the desert camp oasis">🏜 DESERT</button>
          <button className={btn + ' !text-amber-300'} onClick={() => api.current.goTo(OFFROAD_MAP.mountain.cx, -560, 4)} title="Zoom to the mountain switchbacks, dirt trails and summit lookout">⛰ MOUNTAINS</button>
          <button className={btn + ' !text-emerald-300'} onClick={() => api.current.goTo(GAS.canopy.x0 + 21, 34, 5)} title="Zoom to the EDENFALL FUEL gas station">⛽ FUEL</button>
          <button className={btn + ' !text-rose-300'} onClick={onClose} title="Close map (M or Esc)">✕ CLOSE</button>
        </div>
      </div>

      {/* PALM GROVE VILLAS panel: ownership, selected villa, teleport / spawn at an owned villa */}
      {(() => {
        const owned = villaStore.owned;
        const target = sel !== null && villaStore.owns(sel) ? sel : owned[0] ?? null;
        const nb = 'pointer-events-auto cursor-pointer rounded border px-1.5 py-0.5 text-[10px] font-bold transition-colors';
        const spawn = () => { if (target !== null && bridge.ui.spawnVilla?.(target)) onClose(); };
        const focusVilla = (id: number) => { selRef.current = id; setSel(id); const m = VILLAS[id - 1].marker; api.current.goTo(m.x, m.z + 6 * VILLAS[id - 1].dir, 4.5); };
        return (
          <div className="pointer-events-none absolute left-4 top-[104px] w-[262px] sm:left-6" style={{ textShadow: 'none' }}>
            <div className="glass pointer-events-auto flex flex-col gap-2 p-3" style={{ borderColor: 'rgba(45,212,191,.35)' }}>
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-black tracking-widest text-teal-300">PALM GROVE VILLAS</span>
                <span className="text-[10px] font-bold text-amber-300">{owned.length} / {VILLAS.length} OWNED</span>
              </div>
              {sel !== null && (
                <div className="rounded-lg border p-2 text-[10px]" style={{ borderColor: villaStore.owns(sel) ? 'rgba(251,191,36,.5)' : 'rgba(45,212,191,.4)', background: 'rgba(8,16,30,.6)' }}>
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-black text-white">{villaTag(sel)}</span>
                    <span className="font-black" style={{ color: villaStore.owns(sel) ? '#fbbf24' : '#2dd4bf' }}>{villaStore.owns(sel) ? 'OWNED' : `${VILLA_PRICE} CC · AVAILABLE`}</span>
                  </div>
                  <div className="mt-1 normal-case opacity-75">{villaStore.owns(sel) ? 'Your villa · teleport here with the button below.' : 'Drive onto its driveway (or walk to its front gate) and press E to buy.'}</div>
                </div>
              )}
              <button
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={spawn}
                disabled={target === null}
                className="w-full rounded-lg py-2 text-[11px] font-black transition-transform enabled:cursor-pointer enabled:text-black enabled:hover:scale-[1.02] disabled:cursor-not-allowed disabled:border disabled:border-white/15 disabled:text-white/40"
                style={target !== null ? { background: 'linear-gradient(90deg,#fbbf24,#2dd4bf)' } : { background: 'rgba(255,255,255,.04)' }}
              >
                {target !== null ? `⌂ TELEPORT / SPAWN AT VILLA #${String(target).padStart(2, '0')}` : '🔒 TELEPORT / SPAWN AT OWNED VILLA'}
              </button>
              {target === null && <div className="text-[9px] normal-case opacity-60">Buy a villa (400 CC) to unlock teleport. Click any villa marker on the map for details.</div>}
              {owned.length > 0 && (
                <div className="flex max-h-[88px] flex-wrap gap-1 overflow-y-auto">
                  {owned.map((id) => (
                    <button key={id} tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => focusVilla(id)}
                      className={nb} style={{ borderColor: id === target ? '#fbbf24' : 'rgba(251,191,36,.35)', color: '#fde68a', background: id === target ? 'rgba(251,191,36,.15)' : 'transparent' }}>
                      #{String(id).padStart(2, '0')}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* footer */}
      <div className="pointer-events-none absolute bottom-4 left-0 right-0 flex flex-col items-center gap-2 text-[10px] sm:bottom-6 sm:text-[11px]">
        <div className="glass flex flex-wrap items-center justify-center gap-x-5 gap-y-1 px-4 py-2">
          <span><i className="mr-1 inline-block h-2 w-2 rounded-full bg-cyan-300" />YOU</span>
          <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-fuchsia-500" />PARKED CAR</span>
          <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-lime-200" />PEDESTRIANS</span>
          <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-rose-400" />TRAFFIC</span>
          <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-slate-200" />TRUCK</span>
          <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-amber-400" />SLIP ROAD</span>
          <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-emerald-700" />PARK</span>
          <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-amber-300" />EDENFALL GALLERIA MALL</span>
          <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-[#e6ccb2]" />WEST BEACH</span>
          <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-sky-600" />OCEAN</span>
          <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-[#8b5e34]" />PIER</span>
          <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-amber-200" />SUSPENSION BRIDGE · CONNECTOR HWY</span>
          <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-emerald-800" />PINE FOREST · FOREST HIGHWAY</span>
          <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-orange-300" />DESERT HIGHWAY · SAND DUNES</span>
          <span><i className="mr-1 inline-block h-2 w-2 rounded-full bg-orange-500" />AL BADAYER DESERT CAMP · DESERT STOP</span>
          <span><i className="mr-1 inline-block h-2 w-2 rounded-full bg-pink-400" />BONNIE'S PUH · BEACH CRYSTAL CAVE</span>
          <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-orange-400" />APEX MOTORS DEALERSHIP</span>
          <span><i className="mr-1 inline-block h-2 w-2 rounded-full bg-teal-400" />VILLA · AVAILABLE (400 CC)</span>
          <span><i className="mr-1 inline-block h-2 w-2 rounded-full bg-amber-400" />VILLA · OWNED</span>
          <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-[#2f3b5e]" />VILLA DISTRICT ROADS</span>
          <span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-emerald-400" />⛽ EDENFALL FUEL</span>
        </div>
        <div className="opacity-80">
          <span className="text-cyan-300">DRAG</span> PAN · <span className="text-cyan-300">SCROLL</span> ZOOM · <Kbd>M</Kbd> / <Kbd>ESC</Kbd> CLOSE · NORTH UP
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ car music player (HUD): import / play-pause / next */
function MusicHud() {
  const [, bump] = useState(0);
  useEffect(() => musicPlayer.subscribe(() => bump((n) => n + 1)), []);
  const v = musicPlayer.syncView();
  const has = v.count > 0;
  // never keep keyboard focus on these buttons: Space (handbrake) must not "click" them
  const noFocus = (e: React.MouseEvent) => e.preventDefault();
  const act = (fn: () => void) => (e: React.MouseEvent<HTMLButtonElement>) => { fn(); e.currentTarget.blur(); };
  const btn = 'pointer-events-auto cursor-pointer rounded border border-cyan-400/25 bg-cyan-400/5 px-2 py-1 text-[10px] font-bold text-cyan-200/90 transition-colors hover:border-cyan-300/80 hover:text-white';
  return (
    <div className="glass pointer-events-auto absolute bottom-5 right-4 flex max-w-[260px] flex-col gap-1.5 px-3 py-2 sm:bottom-6 sm:right-6" style={{ opacity: 0.9 }}>
      <div className="flex items-center gap-2">
        <button tabIndex={-1} onMouseDown={noFocus} onClick={act(() => musicPlayer.openPicker())} className={btn} title="Import songs from your PC (U)">
          ♪ IMPORT MUSIC <Kbd>U</Kbd>
        </button>
        {has && (
          <>
            <button tabIndex={-1} onMouseDown={noFocus} onClick={act(() => musicPlayer.toggle())} className={btn} title="Play / pause (P)">{v.playing ? '❚❚' : '▶'}</button>
            <button tabIndex={-1} onMouseDown={noFocus} onClick={act(() => musicPlayer.next())} className={btn} title="Next track (N)">⏭</button>
          </>
        )}
      </div>
      {has && (
        <div className="flex items-center gap-2 text-[10px]">
          <span className={'inline-block h-1.5 w-1.5 shrink-0 rounded-full ' + (v.playing ? 'bg-emerald-300 shadow-[0_0_8px_#6ee7b7]' : 'bg-amber-300')} />
          <span className="truncate text-cyan-100/90" title={v.title}>{v.title}</span>
          <span className="shrink-0 opacity-60">{v.index}/{v.count}</span>
        </div>
      )}
    </div>
  );
}

export default function App() {
  const host = useRef<HTMLDivElement>(null);

  const [mapOpen, setMapOpen] = useState(false);
  const mapOpenRef = useRef(false);
  // APEX MOTORS dealership overlay (opened with E at the owner's desk / a display car)
  const [dealerOpen, setDealerOpen] = useState(false);
  const dealerOpenRef = useRef(false);
  const setDealer = useCallback((v: boolean) => {
    dealerOpenRef.current = v;
    bridge.paused = v; // freezes the simulation while the showroom UI is up
    setDealerOpen(v);
    if (!v) (document.activeElement as HTMLElement | null)?.blur?.();
  }, []);
  // PALM GROVE VILLAS purchase modal (opened with E on a driveway / at a front gate)
  const [villaOpen, setVillaOpen] = useState<number | null>(null);
  const villaOpenRef = useRef<number | null>(null);
  const setVilla = useCallback((id: number | null) => {
    villaOpenRef.current = id;
    bridge.paused = id !== null; // freezes the simulation while the deed is on the desk
    setVillaOpen(id);
    if (id === null) (document.activeElement as HTMLElement | null)?.blur?.();
  }, []);
  // DUNES 4X4 RENTALS desk (E at the booth)
  const [rentalOpen, setRentalOpen] = useState(false);
  const rentalOpenRef = useRef(false);
  const setRental = useCallback((v: boolean) => {
    rentalOpenRef.current = v;
    bridge.paused = v;
    setRentalOpen(v);
    if (!v) (document.activeElement as HTMLElement | null)?.blur?.();
  }, []);
  const setMap = useCallback((v: boolean) => {
    mapOpenRef.current = v;
    bridge.paused = v; // freezes the simulation while the map is up
    setMapOpen(v);
  }, []);

  useEffect(() => {
    const stop = startGame(host.current!);
    return stop;
  }, []);
  useEffect(() => {
    bridge.ui.openDealer = () => { if (bridge.playing && !mapOpenRef.current) setDealer(true); };
    bridge.ui.openVilla = (id) => { if (bridge.playing && !mapOpenRef.current && !dealerOpenRef.current) setVilla(id); };
    bridge.ui.openRental = () => { if (bridge.playing && !mapOpenRef.current && !dealerOpenRef.current) setRental(true); };
    return () => { bridge.ui.openDealer = null; bridge.ui.openVilla = null; bridge.ui.openRental = null; };
  }, [setDealer, setVilla, setRental]);

  // M toggles the full-screen map, Esc closes it
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (villaOpenRef.current !== null) { // villa deed: Esc / E closes it (Enter buys, handled by the overlay)
        if (e.code === 'Escape' || e.code === 'KeyE') setVilla(null);
        return;
      }
      if (rentalOpenRef.current) { // rental desk: Esc / E closes it (and the same key press must not re-open it)
        if (e.code === 'Escape' || e.code === 'KeyE') { e.stopImmediatePropagation(); setRental(false); }
        return;
      }
      if (dealerOpenRef.current) { // showroom UI: Esc / E closes it, everything else is ignored
        if (e.code === 'Escape' || e.code === 'KeyE') setDealer(false);
        return;
      }
      if (e.code === 'KeyM') {
        if (mapOpenRef.current) setMap(false);
        else if (bridge.playing && bridge.map) setMap(true);
      } else if (e.code === 'Escape' && mapOpenRef.current) setMap(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      bridge.paused = false;
    };
  }, [setMap, setDealer, setVilla, setRental]);

  return (
    <>
      <div ref={host} className="fixed inset-0" />
      <div id="vignette" />

      {/* HUD */}
      <div id="hud" className="hud fixed inset-0 pointer-events-none select-none text-cyan-50">
        {/* top-left: title + compact CC balance pill */}
        <div className="absolute top-4 left-4 sm:top-6 sm:left-6">
          <div className="font-black text-xl sm:text-2xl tracking-widest text-cyan-300">DREAMLIFE</div>
          <div className="text-[10px] sm:text-xs text-fuchsia-300 opacity-90">EDENFALL METROPOLIS // LEFT-HAND DRIVE // RIGHT-SIDE TRAFFIC</div>
          {/* economy: just the CC balance (CC is earned by mining crystals in Bonnie's Puh) */}
          <div
            className="relative mt-3 inline-flex items-center gap-2 rounded-full border px-3 py-1.5"
            title="CC · earn it by mining crystals in Bonnie's Puh (+10 CC per pickaxe swing)"
            style={{ background: 'linear-gradient(180deg, rgba(36,8,28,.72), rgba(14,8,26,.55))', borderColor: 'rgba(255,110,200,.45)', boxShadow: '0 0 16px rgba(255,47,160,.2)', backdropFilter: 'blur(6px)' }}
          >
            <span className="inline-flex h-[18px] w-[18px] items-center justify-center rounded-full text-[9px] font-black text-[#4a0d37]" style={{ background: 'radial-gradient(circle at 35% 30%,#ffe3f4,#ff5fb8 70%)', boxShadow: '0 0 8px rgba(255,95,184,.7)' }}>C</span>
            <span id="ccBal" className="text-base font-black text-white tabular-nums leading-none transition-colors duration-300">500</span>
            <span className="text-[10px] font-black text-pink-300 leading-none">CC</span>
            <div id="ccPops" className="pointer-events-none absolute left-1/2 top-0 h-0 w-0" />
          </div>
        </div>

        {/* top-right: time + minimap */}
        <div className="absolute top-4 right-4 sm:top-6 sm:right-6 flex flex-col gap-2 items-end">
          <div id="timeChip" className="glass px-4 py-2 w-[230px]" title="1 real hour = 1 in-game day">
            <div className="flex items-center justify-between text-xs">
              <span className="opacity-70">TIME</span>
              <span className="flex items-center gap-2">
                <span id="clockLabel" className="font-black text-sm tabular-nums text-white">09:00</span>
                <span id="timeLabel" className="font-black text-sm">☀ DAY</span>
              </span>
            </div>
            <div
              className="relative mt-2 h-1.5 rounded-full overflow-hidden"
              style={{ background: 'linear-gradient(90deg,#040814 0%,#040814 18%,#38bdf8 29%,#38bdf8 66%,#f97316 74%,#311042 80%,#040814 85%,#040814 100%)' }}
            >
              <div id="timeMark" className="absolute top-[-2px] h-[10px] w-[3px] bg-white rounded shadow-[0_0_8px_#fff]" style={{ left: '0%' }} />
            </div>
          </div>
          {/* minimap / radar */}
          <div className="mt-1 flex flex-col items-center">
            <div
              className="minimap-wrap pointer-events-auto cursor-pointer"
              title="Open the full-screen map (M)"
              onClick={() => { if (bridge.playing && bridge.map) setMap(true); }}
            >
              <canvas id="minimap" style={{ width: 184, height: 184 }} />
              <div className="minimap-ring" />
            </div>
            <div id="locLabel" className="mt-1 text-[10px] tracking-widest text-cyan-200/90">—</div>
            <div className="text-[9px] text-cyan-300/80">CLICK OR <Kbd>M</Kbd> FOR MAP</div>
            <div className="text-[9px] opacity-60 flex gap-3 mt-0.5">
              <span><i className="inline-block w-2 h-2 rounded-sm bg-rose-400 mr-1" />TRAFFIC</span>
              <span><i className="inline-block w-2 h-2 rounded-sm bg-amber-400 mr-1" />SLIP</span>
            </div>
          </div>
        </div>

        {/* enter-vehicle prompt (shown on foot, within 3 m of the driver's door) */}
        <div
          id="enterPrompt"
          className="glass absolute left-1/2 bottom-[21%] flex items-center gap-3 px-5 py-2.5 text-sm sm:text-base text-white"
          style={{ opacity: 0, transform: 'translate(-50%,8px)', transition: 'opacity .25s, transform .25s', borderColor: 'rgba(34,211,238,.55)', boxShadow: '0 0 22px rgba(34,211,238,.35)' }}
        >
          <span>Press <b className="text-cyan-300">[F]</b> to Enter Vehicle</span>
        </div>

        {/* APEX MOTORS: desk / display-car prompt (shown on foot inside the showroom) */}
        <div
          id="dealPrompt"
          className="glass absolute left-1/2 bottom-[21%] flex items-center gap-3 px-5 py-2.5 text-sm sm:text-base text-white"
          style={{ opacity: 0, transform: 'translate(-50%,8px)', transition: 'opacity .25s, transform .25s', borderColor: 'rgba(255,140,50,.6)', boxShadow: '0 0 22px rgba(255,122,26,.35)' }}
        />

        {/* PALM GROVE VILLAS / EDENFALL FUEL interaction prompt (driveway, front gate, pump bay) */}
        <div
          id="actPrompt"
          className="glass absolute left-1/2 bottom-[27%] flex items-center gap-3 px-5 py-2.5 text-sm sm:text-base text-white"
          style={{ opacity: 0, transform: 'translate(-50%,8px)', transition: 'opacity .25s, transform .25s', borderColor: 'rgba(45,212,191,.6)', boxShadow: '0 0 22px rgba(45,212,191,.35)' }}
        />

        {/* live refuelling progress bar (10 s) */}
        <div
          id="refuelBox"
          className="glass absolute left-1/2 bottom-[34%] flex w-[min(340px,86vw)] flex-col gap-2 px-5 py-3 text-white"
          style={{ opacity: 0, transform: 'translate(-50%,8px)', transition: 'opacity .25s, transform .25s', borderColor: 'rgba(52,211,153,.7)', boxShadow: '0 0 26px rgba(16,185,129,.4)' }}
        >
          <div className="flex items-center justify-between text-[10px] tracking-widest text-emerald-300"><span>⛽ EDENFALL FUEL</span><span>20 CC · FULL TANK</span></div>
          <div id="refuelTxt" className="text-center text-base font-black sm:text-lg">Refueling... 10s</div>
          <div className="h-2.5 overflow-hidden rounded-full bg-white/10">
            <div id="refuelBar" className="h-full rounded-full" style={{ width: '0%', background: 'linear-gradient(90deg,#10b981,#6ee7b7)', boxShadow: '0 0 12px #34d399' }} />
          </div>
        </div>

        {/* pickaxe / mining hint (Bonnie's Puh) + big floating +10 CC */}
        <div
          id="mineHint"
          className="glass absolute left-1/2 bottom-[27%] -translate-x-1/2 px-5 py-2 text-sm text-pink-100 sm:text-base"
          style={{ opacity: 0, transition: 'opacity .25s', borderColor: 'rgba(255,150,210,.45)' }}
        />
        <div id="centerPops" className="pointer-events-none absolute left-1/2 top-[40%] h-0 w-0" />

        {/* toast */}
        <div id="toast" className="absolute top-20 left-1/2 -translate-x-1/2 text-sm sm:text-base text-white glass px-5 py-2 opacity-0">—</div>

        {/* bottom-left gauge */}
        <div className="absolute bottom-5 left-4 sm:bottom-6 sm:left-6 flex flex-col items-start gap-2">
          {/* fuel gauge: visible while driving (also in the cockpit view), hidden on foot */}
          <div id="fuelHud" className="glass flex w-[236px] items-center gap-3 px-4 py-2" style={{ display: 'none' }}>
            <span className="text-[10px] font-black tracking-widest text-emerald-300">⛽ FUEL</span>
            <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-white/10" style={{ boxShadow: 'inset 0 0 6px rgba(0,0,0,.6)' }}>
              <div id="fuelBar" className="h-full rounded-full" style={{ width: '100%', background: 'linear-gradient(90deg,#10b981,#6ee7b7)', transition: 'width .15s linear' }} />
            </div>
            <span id="fuelPct" className="w-[52px] text-right text-xs font-black tabular-nums text-white">100%</span>
          </div>
          <div id="gauge" className="glass px-5 py-3 flex items-end gap-5">
            <div className="text-center"><div className="text-[10px] opacity-70">GEAR</div><div id="gear" className="text-3xl font-black text-amber-300">N</div></div>
            <div className="text-center"><div id="speed" className="text-5xl sm:text-6xl font-black text-white leading-none">0</div><div className="text-[10px] opacity-70">KM/H</div></div>
            <div className="text-center"><div className="text-[10px] opacity-70">CAM</div><div id="camMode" className="text-sm font-bold text-cyan-300">CHASE</div></div>
          </div>
        </div>

        <MusicHud />
      </div>

      {mapOpen && <MapOverlay onClose={() => setMap(false)} />}
      {dealerOpen && <DealerOverlay onClose={() => setDealer(false)} />}
      {rentalOpen && <RentalOverlay onClose={() => setRental(false)} />}
      {!mapOpen && !rentalOpen && !dealerOpen && villaOpen === null && <RecoveryHud />}
      {villaOpen !== null && <VillaOverlay id={villaOpen} onClose={() => setVilla(null)} />}

      {/* start overlay */}
      <div id="start" className="hud">
        <div className="text-fuchsia-300 text-xs sm:text-sm mb-3">EDENFALL METROPOLIS // DRY ASPHALT CRUISE</div>
        <div className="title">DREAMLIFE</div>
        <div className="mt-4 text-xs sm:text-sm text-cyan-200">OPEN-WORLD SKYSCRAPER CITY · KEEP RIGHT · TAKE THE SLIP ROADS</div>
        <div id="startPrompt" className="mt-10 text-lg sm:text-xl font-black text-amber-300">GENERATING CITY…</div>
        <div className="mt-6 text-[11px] sm:text-xs opacity-75 leading-6 normal-case px-6">
          WASD / ARROWS drive · S when stopped = reverse · SPACE handbrake drift<br />
          C camera (chase · hood · LHD cockpit · far) · F exit / enter car · M map · V reset to lane · time runs on its own: 1 real hour = 1 in-game day<br />
          <span className="text-amber-300">PINE FOREST OFF-ROAD: 6 open guardrail gaps lead onto 2 dirt trails &amp; the mountain switchbacks · step out (F) anywhere in the forest, trails or mountains and press G to pitch camp &amp; light a fire (3 camps max · G near a camp packs it up)</span><br />
          <span className="text-amber-300">DUNES 4X4 RENTALS [E] where the highway meets the sand · stuck? [X] self-recovery or [H] tow truck · after 21:00 watch the dunes for a lantern</span>
          <span className="text-orange-300">GULF DESERT: the DESERT HIGHWAY leaves the east end of the central avenue · 4 lanes, amber streetlamps, DESERT STOP fuel &amp; rest · leave the tarmac to dune-bash &amp; drift (golden sand plumes) · step out (F) anywhere on the dunes and press G to set up a Gulf Desert Camp (3 max) · hold SPACE to throw long HAJWALA drifts across the 32 m wide highway (skid marks + tyre smoke) · AL BADAYER DESERT CAMP (Majlis tent, bonfire, BBQ, 4x4 parking) lies in a dune valley just south of the highway</span><br />
          Drive west to the open sunset beach &amp; pier · take the CONNECTOR HIGHWAY (2nd ST, west) over the SUSPENSION BRIDGE to the PINE FOREST HIGHWAY · above 120 km/h the car starts to shake<br />
          U import your music · P play / pause · N next track (N = mute when no music is loaded · Shift+N always mutes)<br />
          On foot: WASD walk · SHIFT sprint · SPACE jump · drag mouse / Q E orbit · C 1st-person<br />
          <span className="text-pink-300">You start with 500 CC · earn more by mining crystals in Bonnie's Puh (pink cave, west beach): X pickaxe, R / click = +10 CC</span><br />
          <span className="text-orange-300">APEX MOTORS (north-west of the central junction): walk in, press E at the owner's desk · cars cost 250 – 400 CC</span><br />
          <span className="text-teal-300">PALM GROVE VILLAS (north: drive up Ave C through the gateway): 25 luxury villas · pull onto a driveway or walk to a front gate and press E · 400 CC each · M map → teleport to an owned villa</span><br />
          <span className="text-emerald-300">EDENFALL FUEL (east of the central junction): the tank drains as you drive · stop in a pump bay and press E · 20 CC = full tank in 10 s</span><br />
          Engine audio is synthesized live — turn your sound on.
        </div>
      </div>
    </>
  );
}
