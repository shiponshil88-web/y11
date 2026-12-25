import { radialTex, beamTex } from './textures';

/** textures shared across modules (created once) */
export const glowTex = radialTex();
export const beamTexture = beamTex();

/* ------------------------------------------------------------------ engine <-> React bridge (full-screen map) */
export type MapPt = [number, number];
export interface MapData {
  blocks: MapPt[][]; islands: MapPt[][]; medians: MapPt[][]; parks: boolean[]; slips: MapPt[][];
  ringIn: number; pitch: number; nodes: number;
  /** Edenfall Galleria luxury mall (minimap + full map) */
  mall?: MallMapData;
  /** APEX MOTORS luxury car dealership (minimap + full map) */
  dealer?: DealerMapData;
  /** PALM GROVE VILLAS: the 25-villa luxury district (minimap + full map) */
  villas?: VillaMapData;
  /** EDENFALL FUEL gas station (minimap + full map) */
  gas?: GasMapData;
  /** Bonnie's Puh cave entrance (map pin) */
  cave?: { x: number; z: number; name: string };
  /** west beach + ocean (map only) */
  beach?: {
    palms: MapPt[]; umbrellas: { x: number; z: number; c: string }[];
    sandX0: number; shoreX: number; pier: { x0: number; x1: number; hw: number; headX0: number; headX1: number; headHw: number };
  };
}
export interface MallMapData {
  name: string; x0: number; x1: number; z0: number; z1: number;
  atrium: [number, number, number, number]; // x0, z0, x1, z1
  fountain: { x: number; z: number; r: number }; plazaZ0: number;
  drive: MapPt[]; driveHW: number;
  doors: { x: number; z: number; w: number; side: 'front' | 'side' }[];
  units: [number, number, number, number][]; // shop blocks (x0, x1, z0, z1)
}
export interface DealerMapData {
  name: string; x0: number; x1: number; zF: number; zB: number;
  door: { x: number; w: number }; bay: { x: number; z: number };
  pads: { x: number; z: number }[]; desk: { x: number; z: number };
  /** centre of the showroom: where the map pin sits */
  pin: { x: number; z: number };
}
type Rect4 = [number, number, number, number]; // x0, z0, x1, z1
export interface VillaMapData {
  name: string; bounds: Rect4;
  roads: Rect4[]; discs: [number, number, number][]; // paved streets + round ends (x, z, r)
  gate: { x: number; z: number };
  villas: { id: number; x: number; z: number; lot: Rect4; house: Rect4; pad: Rect4; spawn: { x: number; z: number; yaw: number } }[];
}
export interface GasMapData {
  name: string; forecourt: Rect4; canopy: Rect4; store: Rect4; islands: Rect4[]; bays: { x: number; z: number }[];
  pin: { x: number; z: number };
}
export interface MapCar { x: number; z: number; yaw: number; truck: boolean; slipping: boolean; alive: boolean }
export const bridge = {
  playing: false, // true once the title screen has been dismissed
  paused: false, // set by the map overlay: freezes the simulation while the big map is open
  map: null as MapData | null,
  /** the controlled entity: the car while driving, the character while on foot (yaw = view heading) */
  player: { x: 0, z: 0, yaw: 0, speed: 0, onFoot: false },
  /** the player's car (shown as a separate marker while the player is on foot) */
  car: { x: 0, z: 0, yaw: 0 },
  cars: [] as readonly MapCar[],
  /** the player's active campsites (G key): live list shared with the minimap / full map */
  camps: [] as readonly { x: number; z: number; yaw: number }[],
  /** the player's desert camps (G in the dunes) */
  desertCamps: [] as readonly { x: number; z: number; yaw: number }[],
  peds: [] as readonly { x: number; z: number }[],
  /** React <-> engine hooks for the dealership overlay */
  ui: {
    openDealer: null as null | (() => void),
    /** DUNES 4X4 RENTALS desk (set by React) + rental actions / stuck pop-up buttons (set by the engine) */
    openRental: null as null | (() => void),
    rent: null as null | ((id: string) => { ok: boolean; msg: string }),
    returnCar: null as null | (() => void),
    currentRental: null as null | (() => string | null),
    recoveryKey: null as null | ((code: string) => void),
    /** equip + drive a car from the garage: spawns it in the dealership's delivery bay (set by the engine) */
    equip: null as null | ((id: string) => boolean),
    /** PALM GROVE VILLAS: open the purchase modal for a villa (set by React) */
    openVilla: null as null | ((id: number) => void),
    /** teleport the player + car to an OWNED villa's driveway (set by the engine) */
    spawnVilla: null as null | ((id: number) => boolean),
  },
};
