import { economy } from './economy';
import { STOCK_COCKPIT, type CockpitStyle } from './cockpit';

/**
 * The garage: every drivable car, its driving physics, engine voice and LHD cockpit styling,
 * plus the player's ownership / equipped-car store (persisted in localStorage).
 * The three APEX MOTORS cars cost 250 / 320 / 400 CC.
 */
export type CarId = 'stock' | 'suv' | 'roadster' | 'supercar';
export const DEALER_CARS: CarId[] = ['suv', 'roadster', 'supercar'];

/** synthesised engine note: a pair of oscillators through a low-pass */
export interface EngineVoice {
  mult: number; // pitch multiplier on the base note
  sub: number; // second oscillator ratio (0.5 = octave below, 1.5 = shrieky fifth above)
  w1: OscillatorType; w2: OscillatorType;
  lp: number; // low-pass multiplier (brightness)
  vol: number; // loudness multiplier
}

export interface CarSpec {
  id: CarId;
  name: string; short: string; tagline: string;
  price: number; // CC
  // ---- physics (metres / second)
  maxSpeed: number; accel: number; brake: number; revMax: number;
  wheelBase: number;
  grip: number; // lateral grip while driving normally
  slideGrip: number; // lateral grip while the handbrake is held (lower = drifts more)
  steerLo: number; steerHi: number; // wheel lock (rad) at standstill / at top speed
  yawRate: number; // cap on yaw rate: higher = turns in tighter at speed
  roll: number; // body roll multiplier
  gearKmh: number; // km/h per gear (6 gears)
  // ---- cameras (offsets relative to the stock sedan)
  hoodDy: number; hoodDz: number; chaseDy: number;
  // ---- sound + cockpit
  engine: EngineVoice;
  cockpit: CockpitStyle;
  // ---- marketing sheet for the showroom UI
  sheet: { engine: string; drive: string; zero100: string; handling: number; accel: number; seats: number; blurb: string };
}

export const CARS: Record<CarId, CarSpec> = {
  stock: {
    id: 'stock', name: 'DL-1 Sports Sedan', short: 'SPORTS SEDAN', tagline: 'YOUR STARTER · FREE', price: 0,
    maxSpeed: 78, accel: 24, brake: 46, revMax: 14, wheelBase: 2.8, grip: 8, slideGrip: 0.9,
    steerLo: 0.55, steerHi: 0.06, yawRate: 21, roll: 1, gearKmh: 50,
    hoodDy: 0, hoodDz: 0, chaseDy: 0,
    engine: { mult: 1, sub: 0.5, w1: 'sawtooth', w2: 'square', lp: 1, vol: 1 },
    cockpit: STOCK_COCKPIT,
    sheet: { engine: '3.0 L TURBO I6', drive: 'RWD', zero100: '4.9 s', handling: 6, accel: 6, seats: 4, blurb: 'The balanced four-door that started it all.' },
  },
  suv: {
    id: 'suv', name: 'Luxury Performance SUV', short: 'PERFORMANCE SUV', tagline: 'COMMANDING · COMFORT · TORQUE', price: 250,
    maxSpeed: 66, accel: 21, brake: 40, revMax: 12, wheelBase: 3.05, grip: 7.2, slideGrip: 1.3,
    steerLo: 0.5, steerHi: 0.05, yawRate: 17, roll: 1.9, gearKmh: 40,
    hoodDy: 0.44, hoodDz: -0.1, chaseDy: 0.55,
    // deep, rumbling twin-turbo V8
    engine: { mult: 0.72, sub: 0.5, w1: 'sawtooth', w2: 'sawtooth', lp: 0.7, vol: 1.15 },
    cockpit: { eyeDy: 0.42, leather: '#5b3b24', stitch: 'rgba(245,220,180,.6)', trim: 0xd6b36a, gauge: ['#7fc4ff', '#f6c35a', '#ff5d5d'], rpmMax: 6, wheelAccent: 0xd6b36a },
    sheet: { engine: '4.4 L TWIN-TURBO V8', drive: 'AWD', zero100: '4.4 s', handling: 5, accel: 6, seats: 5, blurb: 'Tall, planted and brutally quick for its size. Cream leather, panoramic glass.' },
  },
  roadster: {
    id: 'roadster', name: 'Open-Top Convertible Roadster', short: 'CONVERTIBLE ROADSTER', tagline: 'WIND · SUN · STEERING FEEL', price: 320,
    maxSpeed: 86, accel: 28, brake: 50, revMax: 14, wheelBase: 2.6, grip: 9.2, slideGrip: 0.85,
    steerLo: 0.63, steerHi: 0.078, yawRate: 25, roll: 0.8, gearKmh: 52,
    hoodDy: -0.1, hoodDz: 0.1, chaseDy: -0.15,
    // raspy, revvy flat-six
    engine: { mult: 1.35, sub: 0.5, w1: 'sawtooth', w2: 'square', lp: 1.35, vol: 0.95 },
    cockpit: { eyeDy: -0.11, leather: '#5d0f1f', stitch: 'rgba(255,210,200,.6)', trim: 0xe8ecf2, gauge: ['#ff9f43', '#ffd166', '#ff3b3b'], rpmMax: 9, open: true, wheelAccent: 0xc8102e },
    sheet: { engine: '3.8 L FLAT-SIX', drive: 'RWD', zero100: '3.6 s', handling: 9, accel: 8, seats: 2, blurb: 'Roof down, sharp turn-in, a howl that begs for a tunnel.' },
  },
  supercar: {
    id: 'supercar', name: 'Twin-Turbo V10 Supercar', short: 'V10 SUPERCAR', tagline: 'THE APEX PREDATOR', price: 400,
    maxSpeed: 100, accel: 36, brake: 58, revMax: 12, wheelBase: 2.7, grip: 8.6, slideGrip: 0.62,
    steerLo: 0.58, steerHi: 0.068, yawRate: 26, roll: 0.55, gearKmh: 60,
    hoodDy: -0.22, hoodDz: 0.2, chaseDy: -0.3,
    // high-pitched twin-turbo V10 scream
    engine: { mult: 1.95, sub: 1.5, w1: 'sawtooth', w2: 'sawtooth', lp: 2.1, vol: 0.85 },
    cockpit: { eyeDy: -0.15, leather: '#0a0b0d', stitch: 'rgba(255,122,0,.8)', trim: 0xff7a00, gauge: ['#a6ff2e', '#ffb020', '#ff2d55'], rpmMax: 10, flatTop: true, wheelAccent: 0xff7a00 },
    sheet: { engine: '5.2 L TWIN-TURBO V10', drive: 'AWD', zero100: '2.4 s', handling: 8, accel: 10, seats: 2, blurb: 'Carbon tub, active aero, 900 hp behind your shoulders. Handle with respect.' },
  },
};
export const topKmh = (id: CarId) => Math.round(CARS[id].maxSpeed * 3.6);

/* ------------------------------------------------------------------ ownership store */
const KEY = 'dreamlifeGarage';
interface Saved { owned: CarId[]; equipped: CarId }
function load(): Saved {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null') as Saved | null;
    if (raw && Array.isArray(raw.owned) && raw.equipped in CARS) {
      const owned = raw.owned.filter((id) => id in CARS);
      if (!owned.includes('stock')) owned.push('stock');
      return { owned, equipped: owned.includes(raw.equipped) ? raw.equipped : 'stock' };
    }
  } catch { /* storage unavailable / corrupt */ }
  return { owned: ['stock'], equipped: 'stock' };
}
let state = load();
const subs = new Set<() => void>();
const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* ignore */ } subs.forEach((f) => f()); };

export const garage = {
  get equipped() { return state.equipped; },
  get owned() { return state.owned; },
  owns: (id: CarId) => state.owned.includes(id),
  /** spend CC and add the car to the garage */
  buy(id: CarId): { ok: boolean; msg: string } {
    const c = CARS[id];
    if (state.owned.includes(id)) return { ok: false, msg: 'ALREADY IN YOUR GARAGE' };
    if (!economy.canAfford(c.price)) return { ok: false, msg: `NOT ENOUGH CC · NEED ${c.price - economy.balance} MORE` };
    if (!economy.spend(c.price, 'dealership')) return { ok: false, msg: 'PURCHASE FAILED' };
    state = { ...state, owned: [...state.owned, id] };
    persist();
    return { ok: true, msg: `PURCHASED · ${c.name.toUpperCase()}` };
  },
  setEquipped(id: CarId) {
    if (!state.owned.includes(id)) return false;
    state = { ...state, equipped: id };
    persist();
    return true;
  },
  subscribe(fn: () => void) { subs.add(fn); return () => { subs.delete(fn); }; },
};
