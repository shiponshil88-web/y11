import { economy } from './economy';
import { VILLA_PRICE } from './config';

/**
 * Villa ownership (persisted in localStorage). Each of the 25 PALM GROVE villas costs 400 CC.
 * Shared by the engine (property markers, interaction), the React overlays (purchase modal, map teleport list).
 */
export const VILLA_COUNT = 25;
const KEY = 'dreamlifeVillas';

function load(): number[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '[]') as unknown;
    if (Array.isArray(raw)) {
      const ids = raw.map((v) => Math.floor(Number(v))).filter((v) => v >= 1 && v <= VILLA_COUNT);
      return Array.from(new Set(ids)).sort((a, b) => a - b);
    }
  } catch { /* storage unavailable / corrupt */ }
  return [];
}
let owned = load();
const subs = new Set<() => void>();
const persist = () => {
  try { localStorage.setItem(KEY, JSON.stringify(owned)); } catch { /* ignore */ }
  subs.forEach((f) => f());
};

export const villaStore = {
  get owned() { return owned; },
  get count() { return owned.length; },
  owns: (id: number) => owned.includes(id),
  /** deduct 400 CC and record the deed */
  buy(id: number): { ok: boolean; msg: string } {
    if (id < 1 || id > VILLA_COUNT) return { ok: false, msg: 'UNKNOWN VILLA' };
    if (owned.includes(id)) return { ok: false, msg: `VILLA #${String(id).padStart(2, '0')} IS ALREADY YOURS` };
    if (!economy.canAfford(VILLA_PRICE)) return { ok: false, msg: `NOT ENOUGH CC · NEED ${VILLA_PRICE - economy.balance} MORE` };
    if (!economy.spend(VILLA_PRICE, 'villa')) return { ok: false, msg: 'PURCHASE FAILED' };
    owned = [...owned, id].sort((a, b) => a - b);
    persist();
    return { ok: true, msg: `VILLA #${String(id).padStart(2, '0')} PURCHASED · −${VILLA_PRICE} CC` };
  },
  subscribe(fn: () => void) { subs.add(fn); return () => { subs.delete(fn); }; },
};
export const villaTag = (id: number) => `VILLA #${String(id).padStart(2, '0')}`;
