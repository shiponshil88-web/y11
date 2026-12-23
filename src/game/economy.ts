/**
 * In-game economy: the CC currency (Cum Coins).
 * One tiny store shared by the engine (earning loops, mining) and any future shop: balance + earn / spend + subscribe.
 * The wallet is persisted in localStorage; a brand-new player starts with 500 CC so they can test buying straight away.
 */
const KEY = 'dreamlifeCC';
export const START_CC = 500;
export const CRUISE_INCOME = 5; // +5 CC ...
export const CRUISE_PERIOD = 30; // ... for every 30 s of driving / exploring
export const MINE_REWARD = 10; // +10 CC per mining action in Bonnie's Puh

type Listener = (balance: number, delta: number, reason: string) => void;

function load(): number {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw !== null) {
      const v = Math.floor(Number(raw));
      if (Number.isFinite(v) && v >= 0) return v;
    }
  } catch { /* storage unavailable */ }
  return START_CC;
}

let balance = load();
let lifetime = 0; // CC earned this session (stats only)
const listeners = new Set<Listener>();

function save() {
  try { localStorage.setItem(KEY, String(balance)); } catch { /* ignore */ }
}
function emit(delta: number, reason: string) {
  save();
  listeners.forEach((fn) => fn(balance, delta, reason));
}

export const economy = {
  get balance() { return balance; },
  get earnedThisSession() { return lifetime; },
  earn(n: number, reason = '') {
    if (n <= 0) return;
    balance += Math.floor(n);
    lifetime += Math.floor(n);
    emit(Math.floor(n), reason);
  },
  /** returns false (and changes nothing) when the player cannot afford it */
  spend(n: number, reason = ''): boolean {
    n = Math.floor(n);
    if (n <= 0 || n > balance) return false;
    balance -= n;
    emit(-n, reason);
    return true;
  },
  canAfford(n: number) { return balance >= n; },
  subscribe(fn: Listener) {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  },
};
