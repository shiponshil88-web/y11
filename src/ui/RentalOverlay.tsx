import { useEffect, useState } from 'react';
import { bridge } from '../game/shared';
import { economy } from '../game/economy';
import { RENTALS, RENTAL_IDS, type RentalId } from '../game/rental4x4';

/** side silhouettes, nose to the left (viewBox 200 x 80) */
const SIL: Record<RentalId, { body: string; glass: string }> = {
  lc200: { body: 'M8 58 L10 38 L20 34 L58 30 L76 10 L168 10 L186 18 L192 36 L193 58 Z', glass: 'M80 14 L164 14 L176 30 L66 30 Z' },
  y61: { body: 'M10 58 L11 36 L58 31 L68 8 L184 8 L188 14 L189 58 Z', glass: 'M72 13 L178 13 L180 30 L65 30 Z' },
  y62: { body: 'M6 58 L8 38 C16 30 36 30 58 28 L80 10 C110 6 150 8 172 12 L190 30 L195 58 Z', glass: 'M84 14 L166 14 L180 28 L66 28 Z' },
  lc100: { body: 'M9 58 L11 40 L24 35 L60 32 L76 12 L172 12 L186 30 L190 58 Z', glass: 'M80 16 L167 16 L178 31 L67 31 Z' },
  pathfinder: { body: 'M16 58 L18 40 L62 33 L78 14 L162 14 L182 34 L184 58 Z', glass: 'M82 18 L134 18 L136 32 L70 32 Z M140 18 L160 18 L170 27 L141 27 Z' },
  hilux: { body: 'M6 58 L8 38 L52 32 L68 11 L122 11 L130 35 L194 35 L195 58 Z', glass: 'M72 15 L118 15 L123 31 L60 31 Z' },
};

export default function RentalOverlay({ onClose }: { onClose: () => void }) {
  const [, bump] = useState(0);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    const off = economy.subscribe(() => bump((n) => n + 1));
    return () => { off(); };
  }, []);
  const current = bridge.ui.currentRental?.() ?? null;

  const rent = (id: RentalId) => {
    const r = bridge.ui.rent?.(id);
    if (r?.ok) onClose();
    else setMsg(r?.msg ?? 'RENTAL DESK IS CLOSED');
  };
  const back = () => { bridge.ui.returnCar?.(); onClose(); };
  const btn = 'w-full rounded-lg py-2 text-xs font-black enabled:cursor-pointer disabled:cursor-not-allowed';

  return (
    <div className="hud fixed inset-0 z-30 flex select-none overflow-y-auto p-3 text-amber-50 sm:p-6" style={{ background: 'radial-gradient(ellipse at center, rgba(40,20,6,.82), rgba(10,5,2,.95))' }}>
      <div className="m-auto w-full max-w-[1040px]">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="text-2xl font-black italic tracking-widest text-amber-300 sm:text-4xl">DUNES 4X4 RENTALS</div>
            <div className="mt-1 text-[10px] text-orange-200/80 sm:text-xs">LIFTED · BALLOON SAND TYRES · BEADLOCKS · SKID PLATE · WHIP FLAGS · LHD</div>
          </div>
          <div className="flex items-center gap-2">
            <div className="rounded-full border border-pink-400/50 px-3 py-1.5 text-sm font-black text-white">{economy.balance.toLocaleString()} <span className="text-pink-300">CC</span></div>
            <button tabIndex={-1} onClick={back} className="cursor-pointer rounded-lg border border-emerald-400/60 px-3 py-2 text-xs font-black text-emerald-300 hover:bg-emerald-400/10">↩ BACK TO MY OWN CAR</button>
            <button tabIndex={-1} onClick={onClose} className="cursor-pointer rounded-lg border border-white/30 px-3 py-2 text-xs font-black hover:bg-white/10">✕ [E]</button>
          </div>
        </div>
        {msg && <div className="mb-3 rounded-lg border border-red-400/60 bg-red-500/10 px-3 py-2 text-xs font-black text-red-300">{msg}</div>}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {RENTAL_IDS.map((id) => {
            const c = RENTALS[id], active = current === id, afford = economy.balance >= c.price;
            return (
              <div key={id} className="flex flex-col gap-2 rounded-2xl border p-3" style={{ background: 'rgba(30,18,8,.9)', borderColor: active ? '#fbbf24' : 'rgba(251,191,36,.2)' }}>
                <svg viewBox="0 0 200 80" className="h-20 w-full">
                  <path d="M152 36 L170 2" stroke="#999" strokeWidth="1.5" />
                  <path d="M170 2 L188 6 L168 11 Z" fill="#e0182d" />
                  <path d={SIL[id].body} fill={c.paintHex} stroke="rgba(255,255,255,.35)" />
                  <path d={SIL[id].glass} fill="#0b1626" />
                  {id === 'y61' && <path d="M12 42 H188" stroke="#d4a938" strokeWidth="3" />}
                  {[46, 156].map((x) => (
                    <g key={x}>
                      <circle cx={x} cy="60" r="17" fill="#0d0d0f" stroke="#333" strokeWidth="2" strokeDasharray="4 3" />
                      <circle cx={x} cy="60" r="8" fill="#888" stroke="#c51526" strokeWidth="2" />
                    </g>
                  ))}
                </svg>
                <div>
                  <div className="text-sm font-black leading-tight text-white">{c.name.toUpperCase()}</div>
                  <div className="mt-1 text-[10px] text-orange-200/80">{c.sheet.engine} · {c.sheet.drive} · {c.sheet.seats} SEATS · {Math.round(c.maxSpeed * 3.6)} KM/H</div>
                </div>
                <p className="min-h-[32px] text-[10px] normal-case leading-snug text-amber-100/70">{c.sheet.blurb}</p>
                <button tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => rent(id)} disabled={!active && !afford} className={btn + ' mt-auto text-black disabled:opacity-50'} style={{ background: active ? '#34d399' : 'linear-gradient(90deg,#f59e0b,#fde68a)' }}>
                  {active ? '✓ RENTED · BRING IT TO THE BAY' : afford ? `RENT · ${c.price} CC` : `NEED ${c.price - economy.balance} MORE CC`}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
