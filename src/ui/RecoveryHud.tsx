import { useSyncExternalStore } from 'react';
import { bridge } from '../game/shared';
import { recoveryStore, ROCKS_NEEDED, TOW_PRICE } from '../game/recovery';

const Bar = ({ v, color, green }: { v: number; color: string; green?: boolean }) => (
  <div className="relative h-3 overflow-hidden rounded-full bg-white/10">
    {green && <div className="absolute inset-y-0 bg-emerald-400/30" style={{ left: '40%', width: '35%' }} />}
    <div className="relative h-full rounded-full" style={{ width: `${v * 100}%`, background: color }} />
  </div>
);

export default function RecoveryHud() {
  const v = useSyncExternalStore(recoveryStore.subscribe, recoveryStore.get);
  if (!v.stage) return null;
  const step = (n: number, text: string) => (
    <li className={`rounded px-2 py-1 ${v.step === n || (n === 1 && v.step === 0) ? 'bg-amber-400/20 font-black text-amber-200' : v.step > n ? 'text-emerald-300' : 'text-white/50'}`}>
      {v.step > n ? '✓' : `${n}.`} {text}
    </li>
  );
  const press = (code: string) => bridge.ui.recoveryKey?.(code);
  return (
    <>
      {v.fade > 0 && <div className="pointer-events-none fixed inset-0 z-10 bg-black" style={{ opacity: v.fade }} />}
      <div className="hud pointer-events-none fixed left-1/2 top-28 z-20 w-[min(94vw,480px)] -translate-x-1/2 select-none text-white">
        {v.stage === 'tow' ? (
          <div className="glass animate-pulse px-4 py-2 text-center text-sm font-black text-amber-300">🚨 {v.towText}</div>
        ) : (
          <div className="glass pointer-events-auto p-3" style={{ borderColor: '#f59e0b' }}>
            <div className="animate-pulse rounded-lg bg-red-600/80 py-1.5 text-center text-sm font-black tracking-wide sm:text-base">⚠️ CAR STUCK IN SOFT SAND!</div>
            <div className="mt-2 text-[11px] font-black text-emerald-300">OPTION 1 — SELF-RECOVERY (FREE){v.onFoot && ' · GET BACK IN THE CAR [F]'}</div>
            <ol className="mt-1 space-y-0.5 text-[11px]">
              {step(1, 'Press [X] to Deflate Tires (15 PSI) & Engage 4L Diff-Lock')}
              {step(2, 'Tap [A] / [D] to Rock Wheels')}
              {step(3, 'Feather [W] Throttle to Break Free!')}
            </ol>
            <div className="mt-2 text-[10px]">
              {v.step === 1 && <><div className="mb-1">DEFLATING… {v.psi} PSI</div><Bar v={(35 - v.psi) / 20} color="#38bdf8" /></>}
              {v.step === 2 && <><div className="mb-1">ROCKING {v.rocks} / {ROCKS_NEEDED} · ALTERNATE A ↔ D</div><Bar v={v.rocks / ROCKS_NEEDED} color="#fbbf24" /></>}
              {v.step === 3 && <>
                <div className="mb-1">REVS · hold and release [W] to stay in the green</div><Bar v={v.revs} color={v.revs > 0.85 ? '#ef4444' : '#fbbf24'} green />
                <div className="my-1">BREAKING FREE {Math.round(v.progress * 100)}%{v.revs > 0.85 && ' · TOO MUCH — DIGGING IN!'}</div><Bar v={v.progress} color="#34d399" />
              </>}
              {v.step === 0 && <button tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => press('KeyX')} className="w-full cursor-pointer rounded-lg bg-emerald-400 py-1.5 text-xs font-black text-black">[X] START SELF-RECOVERY</button>}
            </div>
            <div className="mt-2 text-[11px] font-black text-amber-300">OPTION 2 — DESERT RECOVERY TOW TRUCK ({TOW_PRICE} CC)</div>
            <button tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => press('KeyH')} className="mt-1 w-full cursor-pointer rounded-lg py-1.5 text-xs font-black text-black" style={{ background: v.canTow ? '#fbbf24' : '#78716c' }}>
              {v.canTow ? `[H] CALL 6x6 TOW TRUCK · ${TOW_PRICE} CC` : `NEED ${TOW_PRICE} CC · USE FREE SELF-RECOVERY`}
            </button>
          </div>
        )}
      </div>
    </>
  );
}
