/**
 * ShipBattle — 5 Historical Naval Ammunition Types & Compatibility Rules
 * Pure simulation data (zero renderer dependencies).
 */

import type { ShipClassId } from '../types';

export type AmmoTypeId =
  | 'round_shot'
  | 'chain_shot'
  | 'bar_shot'
  | 'grape_shot'
  | 'explosive_shot';

export interface AmmoSpec {
  id: AmmoTypeId;
  nameVi: string;
  shortVi: string;
  roleVi: string;
  /** Maximum effective range in world meters/units */
  maxRange: number;
  minRange: number;
  /** Muzzle speed in world units/sec */
  muzzleSpeed: number;
  /** Aerodynamic drag coefficient (higher for chain/bar/grape) */
  airDrag: number;
  /** Number of sub-projectiles per cannon (1 for single shot/bar/chain/shell, 5 for grape cluster) */
  pelletsPerGun: number;
  /** Horizontal deterministic fan spread in radians across pellets (0 for single projectile) */
  pelletFanRad: number;
  /** Reload duration multiplier relative to ship's base reloadSec */
  reloadMult: number;
  /** Component damage weights */
  hullDamage: number;
  sailDamage: number;
  mastDamage: number;
  /** Crew suppression (slows enemy reload & helm/sail trim speed) */
  crewShock: number;
  /** Deck fire ignition power (0..1) */
  firePower: number;
  /** Requires heavy Paixhans / shell-capable gun deck */
  requiresHeavyOrdnance: boolean;
  /** Visual & audio signature tag */
  visualKind: 'iron_ball' | 'spinning_chain' | 'tumbling_bar' | 'grape_cluster' | 'explosive_shell';
  arcColorHex: number;
}

/** Ships equipped with heavy shell-firing ordnance compatible with `explosive_shot` */
export const HEAVY_ORDNANCE_SHIPS: ReadonlySet<ShipClassId> = new Set<ShipClassId>([
  'pirate_galleon',
  'royal_frigate',
  'man_o_war',
]);

export function isAmmoCompatibleWithShip(ammo: AmmoTypeId, shipClass: ShipClassId): boolean {
  if (ammo === 'explosive_shot') {
    return HEAVY_ORDNANCE_SHIPS.has(shipClass);
  }
  return true;
}

export const AMMO_ORDER: AmmoTypeId[] = [
  'round_shot',
  'chain_shot',
  'bar_shot',
  'grape_shot',
  'explosive_shot',
];

export const AMMO_SPECS: Record<AmmoTypeId, AmmoSpec> = {
  round_shot: {
    id: 'round_shot',
    nameVi: 'Round Shot (Đạn Cầu Đặc)',
    shortVi: 'Đạn Cầu',
    roleVi: 'Tầm xa • Xuyên thủng mạn gỗ & gây tràn nước',
    maxRange: 540,
    minRange: 65,
    muzzleSpeed: 435,
    airDrag: 0.035,
    pelletsPerGun: 1,
    pelletFanRad: 0,
    reloadMult: 1.0,
    hullDamage: 0.095,
    sailDamage: 0.02,
    mastDamage: 0.045,
    crewShock: 0.08,
    firePower: 0.05,
    requiresHeavyOrdnance: false,
    visualKind: 'iron_ball',
    arcColorHex: 0xe6ba67,
  },
  chain_shot: {
    id: 'chain_shot',
    nameVi: 'Chain Shot (Đạn Xích Đôi)',
    shortVi: 'Đạn Xích',
    roleVi: 'Tầm trung • Xé rách buồm & cắt dây thừng kìm tốc độ',
    maxRange: 395,
    minRange: 55,
    muzzleSpeed: 365,
    airDrag: 0.085,
    pelletsPerGun: 1,
    pelletFanRad: 0,
    reloadMult: 1.12,
    hullDamage: 0.022,
    sailDamage: 0.19,
    mastDamage: 0.065,
    crewShock: 0.06,
    firePower: 0.0,
    requiresHeavyOrdnance: false,
    visualKind: 'spinning_chain',
    arcColorHex: 0x52e0d4,
  },
  bar_shot: {
    id: 'bar_shot',
    nameVi: 'Bar Shot (Đạn Thanh Tạ)',
    shortVi: 'Đạn Thanh',
    roleVi: 'Tầm trung-gần • Đập gãy cột buồm & xà ngang',
    maxRange: 355,
    minRange: 55,
    muzzleSpeed: 345,
    airDrag: 0.095,
    pelletsPerGun: 1,
    pelletFanRad: 0,
    reloadMult: 1.18,
    hullDamage: 0.038,
    sailDamage: 0.085,
    mastDamage: 0.24,
    crewShock: 0.08,
    firePower: 0.0,
    requiresHeavyOrdnance: false,
    visualKind: 'tumbling_bar',
    arcColorHex: 0x9ad0ff,
  },
  grape_shot: {
    id: 'grape_shot',
    nameVi: 'Grape Shot (Đạn Chùm)',
    shortVi: 'Đạn Chùm',
    roleVi: 'Tầm gần • Quét sàn pháo, làm chậm nạp đạn & lái tàu địch',
    maxRange: 255,
    minRange: 35,
    muzzleSpeed: 335,
    airDrag: 0.135,
    pelletsPerGun: 4,
    pelletFanRad: 0.11,
    reloadMult: 0.92,
    hullDamage: 0.012,
    sailDamage: 0.038,
    mastDamage: 0.015,
    crewShock: 0.22,
    firePower: 0.0,
    requiresHeavyOrdnance: false,
    visualKind: 'grape_cluster',
    arcColorHex: 0xc5a3ff,
  },
  explosive_shot: {
    id: 'explosive_shot',
    nameVi: 'Explosive Shot (Đạn Nổ Hải Pháo)',
    shortVi: 'Đạn Nổ',
    roleVi: 'Chỉ pháo hạng nặng • Nổ phá thân tàu & đốt cháy boong',
    maxRange: 465,
    minRange: 85,
    muzzleSpeed: 395,
    airDrag: 0.052,
    pelletsPerGun: 1,
    pelletFanRad: 0,
    reloadMult: 1.42,
    hullDamage: 0.135,
    sailDamage: 0.075,
    mastDamage: 0.095,
    crewShock: 0.16,
    firePower: 0.48,
    requiresHeavyOrdnance: true,
    visualKind: 'explosive_shell',
    arcColorHex: 0xff6b4a,
  },
};
