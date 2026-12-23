import { radialTex, beamTex } from './textures';

/** textures shared across modules (created once) */
export const glowTex = radialTex();
export const beamTexture = beamTex();

/* ------------------------------------------------------------------ engine <-> React bridge (full-screen map) */
export type MapPt = [number, number];
export interface MapData {
  blocks: MapPt[][]; islands: MapPt[][]; medians: MapPt[][]; parks: boolean[]; slips: MapPt[][];
  ringIn: number; pitch: number; nodes: number;
  /** west beach + ocean (map only) */
  beach?: {
    palms: MapPt[]; umbrellas: { x: number; z: number; c: string }[];
    sandX0: number; shoreX: number; pier: { x0: number; x1: number; hw: number; headX0: number; headX1: number; headHw: number };
  };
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
  peds: [] as readonly { x: number; z: number }[],
};
