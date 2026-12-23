import { useEffect, useState } from 'react';
import { economy } from '../game/economy';
import { villaStore, villaTag } from '../game/villaStore';
import { VILLAS, VILLA_PRICE } from '../game/config';

/** a stylised side-on illustration of the modern white-concrete-and-glass villa with its lit pool */
function VillaArt({ owned }: { owned: boolean }) {
  const accent = owned ? '#fbbf24' : '#2dd4bf';
  return (
    <svg viewBox="0 0 320 150" className="w-full" style={{ filter: `drop-shadow(0 8px 18px ${accent}44)` }}>
      <defs>
        <linearGradient id="vsky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#0c1a36" /><stop offset="1" stopColor="#25345f" /></linearGradient>
        <linearGradient id="vglass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffe3b0" stopOpacity=".95" /><stop offset="1" stopColor="#f7b267" stopOpacity=".8" /></linearGradient>
        <linearGradient id="vpool" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#12c2e9" /><stop offset="1" stopColor="#5cf0ff" /></linearGradient>
      </defs>
      <rect width="320" height="150" rx="12" fill="url(#vsky)" />
      <circle cx="268" cy="30" r="11" fill="#e8efff" opacity=".9" />
      <rect y="118" width="320" height="32" fill="#14402d" />
      {/* palms */}
      {[22, 300].map((x) => (
        <g key={x}>
          <path d={`M${x} 120 Q${x + 4} 90 ${x + 2} 66`} stroke="#6a4e34" strokeWidth="4" fill="none" />
          {[-34, -12, 10, 32].map((a) => <path key={a} d={`M${x + 2} 66 Q${x + 2 + a * 0.6} ${50 - Math.abs(a) * 0.1} ${x + 2 + a} ${70 + Math.abs(a) * 0.2}`} stroke="#3f9a54" strokeWidth="3.4" fill="none" strokeLinecap="round" />)}
        </g>
      ))}
      {/* ground floor + upper floor cantilever */}
      <rect x="52" y="82" width="170" height="38" fill="#f1f2f4" />
      <rect x="40" y="76" width="194" height="6" fill="#e4e6ea" />
      <rect x="112" y="40" width="168" height="34" fill="#f7f8fa" />
      <rect x="100" y="34" width="192" height="6" fill="#d9dce2" />
      <rect x="62" y="88" width="64" height="28" fill="url(#vglass)" />
      <rect x="150" y="88" width="62" height="28" fill="url(#vglass)" />
      <rect x="132" y="48" width="118" height="20" fill="url(#vglass)" />
      <rect x="258" y="46" width="12" height="26" fill="#8c5a38" />
      <rect x="130" y="90" width="16" height="30" fill="#7a4a2c" />
      <rect x="226" y="74" width="4" height="46" fill="#1c2027" />
      {/* pool */}
      <rect x="60" y="126" width="120" height="14" rx="3" fill="url(#vpool)" />
      <rect x="60" y="126" width="120" height="14" rx="3" fill="none" stroke="#e8e2d4" strokeWidth="2.5" />
      <ellipse cx="120" cy="133" rx="70" ry="9" fill={accent} opacity=".12" />
      {/* lamps */}
      {[56, 126, 228].map((x) => <circle key={x} cx={x} cy="86" r="2.4" fill="#ffc878" />)}
    </svg>
  );
}

export default function VillaOverlay({ id, onClose }: { id: number; onClose: () => void }) {
  const [, bump] = useState(0);
  const [msg, setMsg] = useState<{ t: string; ok: boolean } | null>(null);
  useEffect(() => {
    const a = economy.subscribe(() => bump((n) => n + 1));
    const b = villaStore.subscribe(() => bump((n) => n + 1));
    return () => { a(); b(); };
  }, []);

  const balance = economy.balance;
  const owned = villaStore.owns(id);
  const afford = balance >= VILLA_PRICE;
  const buy = () => {
    const r = villaStore.buy(id);
    setMsg({ t: r.msg, ok: r.ok });
  };
  // Enter = buy (the app handles E / Esc to close)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Enter' && !e.repeat && !villaStore.owns(id)) buy();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const d = VILLAS[id - 1];
  const accent = owned ? '#fbbf24' : '#2dd4bf';
  const feats = ['Modern white-concrete & glass architecture', 'Private driveway parking pad', 'Illuminated backyard pool', 'Warm architectural lighting at night', d.grand ? 'Grand Estate · roundabout frontage' : 'Palm-lined residential street'];

  return (
    <div className="hud fixed inset-0 z-30 flex select-none overflow-y-auto p-3 text-cyan-50 sm:p-6" style={{ background: 'radial-gradient(ellipse at center, rgba(4,8,20,.7), rgba(2,4,12,.92))', backdropFilter: 'blur(6px)' }}>
      <div
        className="m-auto w-full max-w-[520px] rounded-2xl border p-5"
        style={{ background: 'linear-gradient(180deg, rgba(14,20,38,.96), rgba(8,12,26,.96))', borderColor: owned ? 'rgba(251,191,36,.6)' : 'rgba(45,212,191,.45)', boxShadow: `0 0 40px ${accent}33` }}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-[10px] tracking-[.3em]" style={{ color: accent }}>PALM GROVE VILLAS · LUXURY NEIGHBOURHOOD</div>
            <div className="mt-1 text-3xl font-black text-white">{villaTag(id)}</div>
          </div>
          <button tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={onClose} className="glass cursor-pointer px-3 py-2 text-xs font-bold text-rose-300 transition-colors hover:text-white">
            ✕ CLOSE <kbd className="ml-1 rounded border border-cyan-400/40 px-1 text-cyan-300">E</kbd>
          </button>
        </div>

        <div className="mt-4 rounded-xl p-2" style={{ background: `radial-gradient(ellipse at 50% 100%, ${accent}22, transparent 70%)` }}>
          <VillaArt owned={owned} />
        </div>

        <ul className="mt-3 grid gap-1 text-[11px] normal-case text-cyan-100/85">
          {feats.map((f) => (
            <li key={f} className="flex items-center gap-2"><span style={{ color: accent }}>◆</span>{f}</li>
          ))}
        </ul>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-baseline gap-1.5">
            <span className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[9px] font-black text-[#4a0d37]" style={{ background: 'radial-gradient(circle at 35% 30%,#ffe3f4,#ff5fb8 70%)' }}>C</span>
            <span className="text-3xl font-black tabular-nums text-white">{VILLA_PRICE}</span>
            <span className="text-sm font-black text-pink-300">CC</span>
          </div>
          <div className="inline-flex items-center gap-2 rounded-full border px-3 py-1.5" style={{ borderColor: 'rgba(255,110,200,.5)', background: 'rgba(36,8,28,.7)' }}>
            <span className="text-[10px] opacity-70">BALANCE</span>
            <span className="text-base font-black tabular-nums text-white">{balance.toLocaleString()}</span>
            <span className="text-[10px] font-black text-pink-300">CC</span>
          </div>
        </div>

        <div className="mt-4">
          {owned ? (
            <div className="rounded-lg border border-amber-300/50 bg-amber-300/10 py-3 text-center text-sm font-black text-amber-200">
              ✓ OWNED · open the map <kbd className="rounded border border-cyan-400/40 px-1 text-cyan-300">M</kbd> to teleport / spawn here
            </div>
          ) : (
            <button
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={buy}
              disabled={!afford}
              className="w-full rounded-lg py-3 text-sm font-black transition-transform enabled:cursor-pointer enabled:text-black enabled:hover:scale-[1.02] disabled:cursor-not-allowed disabled:border disabled:border-rose-400/40 disabled:text-rose-300/80"
              style={afford ? { background: 'linear-gradient(90deg,#2dd4bf,#fcd34d)' } : { background: 'rgba(255,60,90,.07)' }}
            >
              {afford ? `BUY VILLA FOR ${VILLA_PRICE} CC` : `NEED ${VILLA_PRICE - balance} MORE CC`}
            </button>
          )}
        </div>
        <div className="mt-3 h-5 text-center text-xs font-bold" style={{ color: msg?.ok ? '#6ee7b7' : '#fda4af' }}>{msg?.t ?? ''}</div>
        <div className="text-center text-[10px] opacity-60">
          <kbd className="rounded border border-cyan-400/40 px-1 text-cyan-300">ENTER</kbd> buy · <kbd className="rounded border border-cyan-400/40 px-1 text-cyan-300">ESC</kbd> / <kbd className="rounded border border-cyan-400/40 px-1 text-cyan-300">E</kbd> close · earn CC by mining crystals in Bonnie&rsquo;s Puh
        </div>
      </div>
    </div>
  );
}
