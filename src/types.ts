import type { SeaStateId } from './physics/gerstnerWaves';

export type ShipClassId =
  | 'pirate_brigantine'
  | 'pirate_galleon'
  | 'royal_frigate'
  | 'man_o_war'
  | 'corsair_schooner';

export type SailTheme =
  | 'pirate_stripe'
  | 'pirate_crimson'
  | 'royal_cream'
  | 'imperial_gold'
  | 'corsair_lateen';

export interface MastConfig {
  yOffset: number;
  yardWidth: number;
  sailBelly: number;
  pennantLength: number;
  /** 3D Mast height in local ship units for realistic 2.5D pitch/roll parallax & shroud ropes */
  mastHeight: number;
  canSnap?: boolean;
  rakeBias?: number;
}

export interface ShipSpec {
  id: ShipClassId;
  nameVi: string;
  vesselTitle: string;
  faction: 'pirate' | 'navy';
  spriteKey: string;
  worldScale: number;
  cruisingSpeed: number;
  turnRate: number;
  /** Displacement mass in metric tons (governs inertia, momentum & collision impulse) */
  massTons: number;
  /** Keel draft in meters (deep draft ships ground earlier on shallow sandbars!) */
  draftMeters: number;
  /** Reload duration in seconds for cannon batteries */
  reloadSec: number;
  /** Whether ship carries forward bow chaser guns */
  hasBowChaser?: boolean;
  sailTheme: SailTheme;
  flagColor: string;
  flagAccent: string;
  masts: MastConfig[];
  gunportYs: number[];
  hullHalfWidth: number;
  hullHalfLength: number;
  lanterns: Array<[number, number]>;
}

export interface EnvironmentState {
  timeOfDay: number;
  autoTimeCycle: boolean;
  windSpeed: number;
  windAngleDeg: number;
  waveHeight: number;
  rainIntensity: number;
  fogDensity: number;
  seaState: SeaStateId;
  autoSeaState: boolean;
}

export type WeatherPresetId =
  | 'tropical_noon'
  | 'golden_sunset'
  | 'moonlit_harbor'
  | 'heavy_storm'
  | 'dense_fog';

export type QualityMode = 'auto' | 'high' | 'mobile60';

export interface PerformanceStats {
  fps: number;
  frameTimeMs: number;
  activeParticles: number;
  qualityResolved: 'high' | 'mobile60';
}
