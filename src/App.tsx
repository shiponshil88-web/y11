import { useCallback, useEffect, useRef, useState } from 'react';
import { startGame } from './game/engine';
import { bridge } from './game/shared';
import { NODES, nodeX, nodeZ } from './game/config';
import { musicPlayer } from './game/music';
import { drawMallPlot, drawBag } from './game/mallMapDraw';

const Kbd = ({ children }: { children: React.ReactNode }) => (
  <kbd className="ml-1 px-1 rounded border border-cyan-400/40 text-cyan-300">{children}</kbd>
);

/* ------------------------------------------------------------------ full-screen interactive city map */
const AVE_LETTERS = 'ABCDEFG';
const SUF = ['ST', 'ND', 'RD'];

function MapOverlay({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const zoomLabel = useRef<HTMLSpanElement>(null);
  // view = world point at the screen centre + zoom multiplier relative to "whole city fits the screen"
  const view = useRef({ x: 0, z: 0, k: 1 });
  const api = useRef({ zoomBy: (_f: number) => {}, locate: () => {}, overview: () => {} });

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
    const K_MIN = 0.75, K_MAX = 18;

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
      v.x = Math.max(-(WEST + 120), Math.min(lim, v.x));
      v.z = Math.max(-lim, Math.min(lim, v.z));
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
    };

    // --- mouse: drag to pan, wheel to zoom
    let drag: { id: number; x: number; y: number } | null = null;
    const down = (e: PointerEvent) => { drag = { id: e.pointerId, x: e.clientX, y: e.clientY }; cv.setPointerCapture(e.pointerId); cv.style.cursor = 'grabbing'; };
    const move = (e: PointerEvent) => {
      if (!drag || drag.id !== e.pointerId) return;
      const s = fit() * view.current.k;
      view.current.x -= (e.clientX - drag.x) / s;
      view.current.z -= (e.clientY - drag.y) / s;
      drag.x = e.clientX; drag.y = e.clientY;
      clampView();
    };
    const up = (e: PointerEvent) => { if (drag && drag.id === e.pointerId) { drag = null; cv.style.cursor = 'grab'; } };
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

      // BONNIE'S PUH pin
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
        ctx.fillStyle = '#ffd1ec'; ctx.font = `900 ${pr * 1.1}px Orbitron, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('⛏', cx, cy - pr * 1.9);
        ctx.restore();
        ctx.save();
        ctx.lineJoin = 'round';
        const fs2 = Math.max(9, Math.min(15, 2.4 * sc + 5));
        ctx.font = `800 ${fs2}px Orbitron, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(6,10,22,.95)'; ctx.strokeText("BONNIE'S PUH", cx, cy + 12);
        ctx.fillStyle = '#ffb3e1'; ctx.fillText("BONNIE'S PUH", cx, cy + 12);
        if (v.k >= 2.2) {
          ctx.font = `700 ${Math.max(8, fs2 * 0.62)}px Orbitron, sans-serif`;
          ctx.lineWidth = 3; ctx.strokeText('PINK CAVE · PICKAXE MINING +10 CC', cx, cy + 12 + fs2 * 1.1);
          ctx.fillStyle = '#ffe1f3'; ctx.fillText('PINK CAVE · PICKAXE MINING +10 CC', cx, cy + 12 + fs2 * 1.1);
        }
        ctx.restore();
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
          <div className="text-[10px] text-fuchsia-300 opacity-90 sm:text-xs">EDENFALL METROPOLIS // 4 × 4 GRID · 16 PLOTS · EDENFALL GALLERIA MALL · WEST BEACH &amp; OCEAN · BONNIE'S PUH</div>
        </div>
        <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-2">
          <button className={btn} onClick={() => api.current.zoomBy(1 / 1.5)} title="Zoom out">−</button>
          <span className="glass min-w-[58px] px-3 py-1.5 text-center text-xs font-bold text-white"><span ref={zoomLabel}>100%</span></span>
          <button className={btn} onClick={() => api.current.zoomBy(1.5)} title="Zoom in">+</button>
          <button className={btn} onClick={() => api.current.locate()} title="Centre on yourself">⌖ FIND ME</button>
          <button className={btn} onClick={() => api.current.overview()} title="Show the whole city">FULL CITY</button>
          <button className={btn + ' !text-rose-300'} onClick={onClose} title="Close map (M or Esc)">✕ CLOSE</button>
        </div>
      </div>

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
          <span><i className="mr-1 inline-block h-2 w-2 rounded-full bg-pink-400" />BONNIE'S PUH CAVE</span>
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
  const setMap = useCallback((v: boolean) => {
    mapOpenRef.current = v;
    bridge.paused = v; // freezes the simulation while the map is up
    setMapOpen(v);
  }, []);

  useEffect(() => {
    const stop = startGame(host.current!);
    return stop;
  }, []);

  // M toggles the full-screen map, Esc closes it
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat) return;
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
  }, [setMap]);

  return (
    <>
      <div ref={host} className="fixed inset-0" />
      <div id="vignette" />

      {/* HUD */}
      <div id="hud" className="hud fixed inset-0 pointer-events-none select-none text-cyan-50">
        {/* top-left: title + score */}
        <div className="absolute top-4 left-4 sm:top-6 sm:left-6">
          <div className="font-black text-xl sm:text-2xl tracking-widest text-cyan-300">DREAMLIFE</div>
          <div className="text-[10px] sm:text-xs text-fuchsia-300 opacity-90">EDENFALL METROPOLIS // LEFT-HAND DRIVE // RIGHT-SIDE TRAFFIC</div>
          <div className="glass mt-3 px-4 py-3 min-w-[190px]">
            <div className="text-[10px] opacity-70">SCORE</div>
            <div id="score" className="text-2xl sm:text-3xl font-black text-white">0</div>
            <div className="flex justify-between gap-6 mt-1 text-[10px] opacity-80">
              <span>BEST <b id="best" className="text-amber-300">0</b></span>
              <span>DIST <b id="dist" className="text-cyan-300">0.0</b> KM</span>
            </div>
          </div>
          {/* economy: CC balance (Cum Coins) + passive cruising income timer */}
          <div className="glass relative mt-2 min-w-[190px] px-4 py-2.5" title="CC = Cum Coins · +5 CC every 30 s of driving or exploring · +10 CC per pickaxe swing in Bonnie's Puh" style={{ borderColor: 'rgba(255,110,200,.4)', boxShadow: '0 0 18px rgba(255,47,160,.18)' }}>
            <div className="flex items-end justify-between">
              <div>
                <div className="text-[10px] opacity-70">BALANCE</div>
                <div className="flex items-baseline gap-1.5">
                  <span className="inline-flex h-5 w-5 translate-y-[3px] items-center justify-center rounded-full text-[9px] font-black text-[#4a0d37]" style={{ background: 'radial-gradient(circle at 35% 30%,#ffe3f4,#ff5fb8 70%)', boxShadow: '0 0 10px rgba(255,95,184,.7)' }}>C</span>
                  <span id="ccBal" className="text-2xl font-black text-white tabular-nums transition-colors duration-300">500</span>
                  <span className="text-sm font-black text-pink-300">CC</span>
                </div>
              </div>
              <div id="ccNext" className="pb-1 text-[9px] text-pink-200/70">+5 CC IN 30S</div>
            </div>
            <div className="mt-1.5 h-[3px] overflow-hidden rounded-full bg-white/10">
              <div id="ccBar" className="h-full rounded-full" style={{ width: '0%', background: 'linear-gradient(90deg,#ff5fb8,#fcd34d)' }} />
            </div>
            <div id="ccPops" className="pointer-events-none absolute left-1/2 top-0 h-0 w-0" />
          </div>
        </div>

        {/* top-right: time + minimap */}
        <div className="absolute top-4 right-4 sm:top-6 sm:right-6 flex flex-col gap-2 items-end">
          <div id="timeChip" className="chip glass px-4 py-2 w-[230px]" title="1 real hour = 1 in-game day · press T to skip Morning → Afternoon → Sunset → Night">
            <div className="flex items-center justify-between text-xs">
              <span className="opacity-70">TIME <Kbd>T</Kbd></span>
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
        <div className="absolute bottom-5 left-4 sm:bottom-6 sm:left-6 glass px-5 py-3 flex items-end gap-5">
          <div className="text-center"><div className="text-[10px] opacity-70">GEAR</div><div id="gear" className="text-3xl font-black text-amber-300">N</div></div>
          <div className="text-center"><div id="speed" className="text-5xl sm:text-6xl font-black text-white leading-none">0</div><div className="text-[10px] opacity-70">KM/H</div></div>
          <div className="text-center"><div className="text-[10px] opacity-70">CAM</div><div id="camMode" className="text-sm font-bold text-cyan-300">CHASE</div></div>
        </div>

        <MusicHud />

        {/* bottom-centre controls */}
        <div className="absolute bottom-5 left-1/2 -translate-x-1/2 text-[10px] sm:text-[11px] opacity-80 text-center leading-5 hidden lg:block">
          <div id="helpDrive">
            W/↑ THROTTLE &nbsp; S/↓ BRAKE · REVERSE<br />
            A/D ←/→ STEER &nbsp; <span className="text-fuchsia-300">SPACE HANDBRAKE DRIFT</span><br />
            C CAMERA (CHASE · HOOD · COCKPIT · FAR) &nbsp; <span className="text-cyan-300">F EXIT CAR</span><br />
            <span className="text-cyan-300">M MAP</span> &nbsp; V RESET TO LANE &nbsp; <span className="text-cyan-300">T TIME OF DAY</span><br />
            <span className="text-fuchsia-300">U IMPORT MUSIC · P PLAY/PAUSE · N NEXT TRACK</span> &nbsp; SHIFT+N MUTE<br />
            <span className="text-pink-300">BONNIE'S PUH (WEST BEACH): F EXIT CAR · WALK DOWN THE PINK ENTRANCE · X PICKAXE</span>
          </div>
          <div id="helpFoot" style={{ display: 'none' }}>
            WASD/ARROWS WALK &nbsp; <span className="text-fuchsia-300">SHIFT SPRINT</span> &nbsp; SPACE JUMP<br />
            DRAG MOUSE / Q E ORBIT CAMERA &nbsp; C 1ST / 3RD PERSON<br />
            <span className="text-cyan-300">F ENTER CAR (WITHIN 3 M OF THE DRIVER DOOR)</span><br />
            <span className="text-cyan-300">M MAP</span> &nbsp; <span className="text-cyan-300">T TIME OF DAY</span><br />
            <span className="text-pink-300">IN BONNIE'S PUH: X EQUIP PICKAXE · R / CLICK SWING (+10 CC)</span><br />
            <span className="text-fuchsia-300">U IMPORT MUSIC · P PLAY/PAUSE · N NEXT TRACK</span> &nbsp; SHIFT+N MUTE
          </div>
        </div>
      </div>

      {mapOpen && <MapOverlay onClose={() => setMap(false)} />}

      {/* start overlay */}
      <div id="start" className="hud">
        <div className="text-fuchsia-300 text-xs sm:text-sm mb-3">EDENFALL METROPOLIS // DRY ASPHALT CRUISE</div>
        <div className="title">DREAMLIFE</div>
        <div className="mt-4 text-xs sm:text-sm text-cyan-200">OPEN-WORLD SKYSCRAPER CITY · KEEP RIGHT · TAKE THE SLIP ROADS</div>
        <div id="startPrompt" className="mt-10 text-lg sm:text-xl font-black text-amber-300">GENERATING CITY…</div>
        <div className="mt-6 text-[11px] sm:text-xs opacity-75 leading-6 normal-case px-6">
          WASD / ARROWS drive · S when stopped = reverse · SPACE handbrake drift<br />
          C camera (chase · hood · LHD cockpit) · F exit / enter car · M map · V reset to lane · T time of day (1 real hour = 1 in-game day)<br />
          Drive west to the open sunset beach &amp; pier · above 120 km/h the car starts to shake<br />
          U import your music · P play / pause · N next track (N = mute when no music is loaded · Shift+N always mutes)<br />
          On foot: WASD walk · SHIFT sprint · SPACE jump · drag mouse / Q E orbit · C 1st-person<br />
          <span className="text-pink-300">You start with 500 CC · earn +5 CC every 30 s of driving / exploring · Bonnie's Puh (pink cave, west beach): X pickaxe, R / click to mine +10 CC</span><br />
          Engine audio is synthesized live — turn your sound on.
        </div>
      </div>
    </>
  );
}
