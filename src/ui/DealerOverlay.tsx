import { useEffect, useState } from 'react';
import { bridge } from '../game/shared';
import { economy } from '../game/economy';
import { CARS, DEALER_CARS, garage, topKmh, type CarId } from '../game/garage';

/** side-on silhouettes (viewBox 200 x 76), tinted with each car's paint colour */
const SIL: Record<CarId, { body: string; glass: string; color: string; wheels: [number, number] }> = {
  stock: {
    body: 'M8 54 L12 42 L46 36 L70 18 L128 18 L156 36 L190 42 L193 54 Z', glass: 'M74 22 L124 22 L146 36 L52 36 Z', color: '#a8123f', wheels: [50, 152],
  },
  suv: {
    body: 'M8 56 L12 36 L44 30 L62 10 L150 10 L170 30 L192 38 L194 56 Z', glass: 'M66 14 L146 14 L162 30 L54 30 Z', color: '#b7a37a', wheels: [52, 152],
  },
  roadster: {
    body: 'M8 54 L16 42 L72 38 L90 28 L102 28 L108 38 L152 40 L192 46 L194 54 Z', glass: 'M92 29 L101 29 L106 38 L88 38 Z', color: '#0f5bd8', wheels: [52, 150],
  },
  supercar: {
    body: 'M6 54 L10 46 L62 38 L98 20 L132 22 L152 36 L192 46 L195 54 Z', glass: 'M100 23 L130 25 L146 36 L84 38 Z', color: '#f26a00', wheels: [54, 150],
  },
};

function Silhouette({ id }: { id: CarId }) {
  const s = SIL[id];
  return (
    <svg viewBox="0 0 200 76" className="w-full" style={{ filter: `drop-shadow(0 6px 14px ${s.color}66)` }}>
      <ellipse cx="100" cy="66" rx="88" ry="5" fill="rgba(0,0,0,.45)" />
      <path d={s.body} fill={s.color} />
      <path d={s.body} fill="url(#sheen)" opacity=".5" />
      <path d={s.glass} fill="#0b1626" opacity=".92" />
      {s.wheels.map((x) => (
        <g key={x}>
          <circle cx={x} cy="56" r="11.5" fill="#0a0a0d" />
          <circle cx={x} cy="56" r="6.2" fill="#9aa3b2" />
          <circle cx={x} cy="56" r="2.2" fill="#0a0a0d" />
        </g>
      ))}
      <defs>
        <linearGradient id="sheen" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".7" />
          <stop offset=".5" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>
    </svg>
  );
}

const Bar = ({ label, v, max, text, color }: { label: string; v: number; max: number; text: string; color: string }) => (
  <div className="flex items-center gap-2 text-[10px]">
    <span className="w-[68px] shrink-0 opacity-70">{label}</span>
    <div className="h-[5px] flex-1 overflow-hidden rounded-full bg-white/10">
      <div className="h-full rounded-full" style={{ width: `${Math.min(100, (v / max) * 100)}%`, background: color }} />
    </div>
    <span className="w-[62px] shrink-0 text-right font-bold text-white">{text}</span>
  </div>
);

export default function DealerOverlay({ onClose }: { onClose: () => void }) {
  const [, bump] = useState(0);
  const [msg, setMsg] = useState<{ t: string; ok: boolean } | null>(null);
  useEffect(() => {
    const a = economy.subscribe(() => bump((n) => n + 1));
    const b = garage.subscribe(() => bump((n) => n + 1));
    return () => { a(); b(); };
  }, []);

  const balance = economy.balance;
  const buy = (id: CarId) => {
    const r = garage.buy(id);
    setMsg({ t: r.msg, ok: r.ok });
  };
  const drive = (id: CarId) => {
    if (bridge.ui.equip?.(id)) onClose();
    else setMsg({ t: 'COULD NOT DELIVER THE CAR', ok: false });
  };

  const card = (id: CarId) => {
    const c = CARS[id];
    const owned = garage.owns(id), equipped = garage.equipped === id;
    const afford = balance >= c.price;
    const accent = id === 'supercar' ? '#ff7a1a' : id === 'roadster' ? '#4aa3ff' : id === 'suv' ? '#ffd37a' : '#9aa7bd';
    return (
      <div
        key={id}
        className="relative flex flex-col gap-3 rounded-2xl border p-4"
        style={{
          background: 'linear-gradient(180deg, rgba(14,20,38,.92), rgba(8,12,26,.92))',
          borderColor: equipped ? accent : 'rgba(120,160,220,.22)',
          boxShadow: equipped ? `0 0 26px ${accent}55` : '0 10px 30px rgba(0,0,0,.35)',
        }}
      >
        {equipped && <div className="absolute right-3 top-3 rounded-full px-2 py-0.5 text-[9px] font-black text-black" style={{ background: accent }}>EQUIPPED</div>}
        {owned && !equipped && <div className="absolute right-3 top-3 rounded-full border border-emerald-400/60 px-2 py-0.5 text-[9px] font-black text-emerald-300">OWNED</div>}
        <div className="rounded-xl px-2 pt-3" style={{ background: `radial-gradient(ellipse at 50% 90%, ${accent}33, transparent 70%)` }}>
          <Silhouette id={id} />
        </div>
        <div>
          <div className="text-[9px] tracking-[.22em]" style={{ color: accent }}>{c.tagline}</div>
          <div className="mt-0.5 text-[15px] font-black leading-tight text-white">{c.name.toUpperCase()}</div>
        </div>
        <div className="flex items-baseline gap-1.5">
          {c.price > 0 ? (
            <>
              <span className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[9px] font-black text-[#4a0d37]" style={{ background: 'radial-gradient(circle at 35% 30%,#ffe3f4,#ff5fb8 70%)' }}>C</span>
              <span className="text-3xl font-black tabular-nums text-white">{c.price}</span>
              <span className="text-sm font-black text-pink-300">CC</span>
            </>
          ) : <span className="text-lg font-black text-white/80">STARTER · FREE</span>}
        </div>
        <div className="flex flex-col gap-1.5">
          <Bar label="TOP SPEED" v={topKmh(id)} max={370} text={`${topKmh(id)} km/h`} color={accent} />
          <Bar label="ACCEL" v={c.sheet.accel} max={10} text={`0-100 ${c.sheet.zero100}`} color={accent} />
          <Bar label="HANDLING" v={c.sheet.handling} max={10} text={`${c.sheet.handling} / 10`} color={accent} />
        </div>
        <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[10px] text-cyan-100/80">
          <span>ENGINE</span><span className="text-right font-bold text-white">{c.sheet.engine}</span>
          <span>DRIVE</span><span className="text-right font-bold text-white">{c.sheet.drive} · LHD</span>
          <span>SEATS</span><span className="text-right font-bold text-white">{c.sheet.seats}</span>
        </div>
        <p className="min-h-[30px] text-[10px] normal-case leading-snug text-cyan-100/70">{c.sheet.blurb}</p>
        <div className="mt-auto">
          {owned ? (
            <button
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => drive(id)}
              className="w-full cursor-pointer rounded-lg py-2.5 text-xs font-black text-black transition-transform hover:scale-[1.02]"
              style={{ background: `linear-gradient(90deg, ${accent}, #fff3d6)` }}
            >
              {equipped ? '▶ DRIVE · DELIVER TO THE BAY' : '▶ EQUIP & DRIVE'}
            </button>
          ) : (
            <button
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => buy(id)}
              disabled={!afford}
              className="w-full rounded-lg py-2.5 text-xs font-black transition-transform enabled:cursor-pointer enabled:text-black enabled:hover:scale-[1.02] disabled:cursor-not-allowed disabled:border disabled:border-rose-400/40 disabled:text-rose-300/80"
              style={afford ? { background: 'linear-gradient(90deg,#ff5fb8,#fcd34d)' } : { background: 'rgba(255,60,90,.07)' }}
            >
              {afford ? `BUY · ${c.price} CC` : `NEED ${c.price - balance} MORE CC`}
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="hud fixed inset-0 z-30 flex select-none overflow-y-auto p-3 text-cyan-50 sm:p-6" style={{ background: 'radial-gradient(ellipse at center, rgba(4,8,20,.72), rgba(2,4,12,.92))', backdropFilter: 'blur(6px)' }}>
      <div className="m-auto w-full max-w-[1120px]">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="flex items-baseline gap-3">
              <span className="text-3xl font-black italic tracking-widest text-white sm:text-4xl">APEX</span>
              <span className="text-lg font-bold tracking-[.4em] text-cyan-300">MOTORS</span>
              <svg width="26" height="22" viewBox="0 0 26 22"><path d="M1 21 L13 1 L25 21 L18 21 L13 12 L8 21 Z" fill="#ff6a00" /></svg>
            </div>
            <div className="mt-1 text-[10px] text-orange-200/80 sm:text-xs">LUXURY PERFORMANCE · 250 – 400 CC · &ldquo;Take your pick. I&rsquo;ll have it waiting in the bay.&rdquo; — MR. APEX</div>
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex items-center gap-2 rounded-full border px-4 py-2" style={{ borderColor: 'rgba(255,110,200,.5)', background: 'rgba(36,8,28,.7)', boxShadow: '0 0 16px rgba(255,47,160,.25)' }}>
              <span className="text-[10px] opacity-70">BALANCE</span>
              <span className="text-xl font-black tabular-nums text-white">{balance.toLocaleString()}</span>
              <span className="text-xs font-black text-pink-300">CC</span>
            </div>
            <button tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={onClose} className="glass cursor-pointer px-4 py-2 text-xs font-bold text-rose-300 transition-colors hover:text-white">✕ CLOSE <kbd className="ml-1 rounded border border-cyan-400/40 px-1 text-cyan-300">E</kbd></button>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-3">{DEALER_CARS.map(card)}</div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[.03] px-4 py-3">
          <div className="flex items-center gap-4">
            <div className="hidden w-[120px] sm:block"><Silhouette id="stock" /></div>
            <div>
              <div className="text-[9px] tracking-[.22em] text-slate-300/80">YOUR GARAGE · {CARS.stock.tagline}</div>
              <div className="text-sm font-black text-white">{CARS.stock.name.toUpperCase()}</div>
              <div className="text-[10px] opacity-70">{topKmh('stock')} km/h · {CARS.stock.sheet.engine} · {garage.equipped === 'stock' ? 'currently equipped' : 'owned'}</div>
            </div>
          </div>
          <button
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => drive('stock')}
            className="cursor-pointer rounded-lg border border-cyan-300/50 px-4 py-2 text-xs font-black text-cyan-200 transition-colors hover:bg-cyan-300/10"
          >
            ▶ {garage.equipped === 'stock' ? 'DRIVE · DELIVER TO THE BAY' : 'EQUIP & DRIVE'}
          </button>
        </div>

        <div className="mt-3 h-5 text-center text-xs font-bold" style={{ color: msg?.ok ? '#6ee7b7' : '#fda4af' }}>{msg?.t ?? ''}</div>
        <div className="text-center text-[10px] opacity-60">Purchases are deducted from your CC balance · earn CC by mining crystals in Bonnie&rsquo;s Puh · bought cars are yours to equip any time · <kbd className="rounded border border-cyan-400/40 px-1 text-cyan-300">ESC</kbd> / <kbd className="rounded border border-cyan-400/40 px-1 text-cyan-300">E</kbd> close</div>
      </div>
    </div>
  );
}
