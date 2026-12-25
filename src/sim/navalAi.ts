/**
 * ShipBattle — Tactical Naval AI Controller (Pure Headless Simulation)
 *
 * Implements:
 * - Wind-aware approach & tacking (uses wind gauge, avoids dead-into-wind irons)
 * - Multi-ray SDF island/shoal/pier hazard avoidance + ship-to-ship collision avoidance (TCPA)
 * - Broadside positioning & stand-off distance maintenance (rotates loaded broadside to bear, swaps sides while reloading)
 * - Tactical ammunition selection (Bar/Chain vs fast undamaged sails, Grape at close range, Explosive/Round for hull)
 * - Wave-roll discipline (waits for steady wave deck angle before pulling lanyard, no blind waste)
 * - Retreat behavior when heavily damaged (>= 60% hull damage or heavy flooding) running downwind!
 */

import type { NavalCollisionWorld } from '../physics/collisionWorld';
import { AMMO_SPECS, isAmmoCompatibleWithShip, type AmmoTypeId } from './ammoTypes';
import type { ShipClassId } from '../types';

export type AiTacticalState =
  | 'PATROL'
  | 'APPROACH'
  | 'BROADSIDE'
  | 'AVOID_HAZARD'
  | 'RETREAT';

export interface AiShipSnapshot {
  id: string;
  classId: ShipClassId;
  faction: 'pirate' | 'navy';
  x: number;
  y: number;
  vx: number;
  vy: number;
  heading: number;
  roll: number;
  forwardSpeed: number;
  sailSetting: number; // 0..1
  damage: number;
  sailDamage: number;
  floodWater: number;
  isGrounded: boolean;
  isCapsized: boolean;
  isSinking: boolean;
  draftMeters: number;
  reloadPort: number;
  reloadStarboard: number;
  waypoints: Array<[number, number]>;
  waypointIdx: number;
}

export interface AiDecisionOutput {
  state: AiTacticalState;
  desiredRudder: number;      // -1..+1
  desiredSailSetting: number; // -0.35..+1.0 (reefing / unfurling / backing off shoal)
  selectedAmmo: AmmoTypeId;
  fireSide: 'port' | 'starboard' | null;
  nextWaypointIdx: number;
}

function wrapAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

export function evaluateNavalAi(
  self: AiShipSnapshot,
  allShips: AiShipSnapshot[],
  collisions: NavalCollisionWorld,
  windAngleDeg: number,
  combatEnabled: boolean
): AiDecisionOutput {
  const fwdX = Math.sin(self.heading);
  const fwdY = -Math.cos(self.heading);
  const rightX = Math.cos(self.heading);
  const rightY = Math.sin(self.heading);

  // 0. If grounded on sandbar, back sails (-0.35) and steer toward deeper water gradient!
  if (self.isGrounded) {
    const q = collisions.query(self.x, self.y);
    const escapeHeading = Math.atan2(q.normalX, -q.normalY);
    const diff = wrapAngle(escapeHeading - self.heading);
    return {
      state: 'AVOID_HAZARD',
      desiredRudder: -Math.max(-1, Math.min(1, diff * 1.5)),
      desiredSailSetting: -0.38,
      selectedAmmo: 'round_shot',
      fireSide: null,
      nextWaypointIdx: self.waypointIdx,
    };
  }

  // 1. Multi-Whisker SDF Land/Shoal/Pier & Ship-to-Ship Collision Avoidance
  let avoidX = 0;
  let avoidY = 0;
  let hazardUrgency = 0;

  const whiskerAngles = [-0.58, -0.26, 0, 0.26, 0.58];
  const lookDistances = [75, 145, 210];

  for (const wa of whiskerAngles) {
    const ang = self.heading + wa;
    const rx = Math.sin(ang);
    const ry = -Math.cos(ang);
    for (const dist of lookDistances) {
      const px = self.x + rx * dist;
      const py = self.y + ry * dist;
      const q = collisions.query(px, py);
      if (q.solidDist < 48 || q.waterDepth < self.draftMeters + 1.1) {
        const weight = (230 - dist) / 160;
        avoidX += q.normalX * weight;
        avoidY += q.normalY * weight;
        hazardUrgency = Math.max(hazardUrgency, weight);
      }
    }
  }

  // Ship-to-ship separation & TCPA collision avoidance
  for (const other of allShips) {
    if (other.id === self.id || other.isSinking) continue;
    const dx = self.x - other.x;
    const dy = self.y - other.y;
    const d = Math.hypot(dx, dy);
    if (d > 1 && d < 215) {
      const w = Math.pow((215 - d) / 215, 1.4) * 2.2;
      avoidX += (dx / d) * w;
      avoidY += (dy / d) * w;
      hazardUrgency = Math.max(hazardUrgency, w * 0.85);
    }
  }

  // Find nearest hostile ship (opposing faction, or player ship if AI duel enabled)
  let enemy: AiShipSnapshot | null = null;
  let enemyDist = Infinity;
  if (combatEnabled) {
    for (const other of allShips) {
      if (other.id === self.id || other.isSinking || other.isCapsized) continue;
      if (other.faction === self.faction) continue;
      const d = Math.hypot(other.x - self.x, other.y - self.y);
      if (d < enemyDist) {
        enemyDist = d;
        enemy = other;
      }
    }
  }

  // Urgent obstacle avoidance overrides offensive steering
  if (hazardUrgency > 0.72) {
    const safeHeading = Math.atan2(avoidX, -avoidY);
    const diff = wrapAngle(safeHeading - self.heading);
    return {
      state: 'AVOID_HAZARD',
      desiredRudder: Math.max(-1, Math.min(1, diff * 2.1)),
      desiredSailSetting: hazardUrgency > 1.25 ? 0.35 : 0.62, // Reef sails slightly for tighter cautious turn!
      selectedAmmo: 'round_shot',
      fireSide: null,
      nextWaypointIdx: self.waypointIdx,
    };
  }

  const windRad = (windAngleDeg * Math.PI) / 180;
  const windVecX = Math.cos(windRad);
  const windVecY = Math.sin(windRad);

  // 2. If no combat or no enemy within 1150m -> Scenic Waypoint Patrol with Wind Awareness
  if (!enemy || enemyDist > 1150) {
    let wpIdx = self.waypointIdx;
    let desiredHeading = self.heading;
    if (self.waypoints.length > 0) {
      const wp = self.waypoints[wpIdx];
      const dx = wp[0] - self.x;
      const dy = wp[1] - self.y;
      if (Math.hypot(dx, dy) < 90) {
        wpIdx = (wpIdx + 1) % self.waypoints.length;
      }
      const nextWp = self.waypoints[wpIdx];
      const tx = nextWp[0] - self.x + avoidX * 85;
      const ty = nextWp[1] - self.y + avoidY * 85;
      desiredHeading = Math.atan2(tx, -ty);
    }
    const diff = wrapAngle(desiredHeading - self.heading);
    return {
      state: 'PATROL',
      desiredRudder: Math.max(-1, Math.min(1, diff * 1.65)),
      desiredSailSetting: 0.72,
      selectedAmmo: 'round_shot',
      fireSide: null,
      nextWaypointIdx: wpIdx,
    };
  }

  // 3. Select Tactical Ammo based on range, ship compatibility & target state
  let chosenAmmo: AmmoTypeId = 'round_shot';
  if (enemyDist < 220) {
    chosenAmmo = 'grape_shot';
  } else if (enemy.sailDamage < 0.38 && enemyDist < 365 && enemy.forwardSpeed > 38) {
    chosenAmmo = enemyDist < 325 ? 'bar_shot' : 'chain_shot';
  } else if (isAmmoCompatibleWithShip('explosive_shot', self.classId) && enemyDist < 440 && enemyDist > 110) {
    chosenAmmo = 'explosive_shot';
  } else {
    chosenAmmo = 'round_shot';
  }
  const ammoSpec = AMMO_SPECS[chosenAmmo];

  // Check if enemy is currently inside Port or Starboard valid broadside arc & wave roll is steady enough!
  const toEnemyX = enemy.x - self.x;
  const toEnemyY = enemy.y - self.y;
  const localFwd = (toEnemyX * fwdX + toEnemyY * fwdY) / enemyDist;
  const localRight = (toEnemyX * rightX + toEnemyY * rightY) / enemyDist;
  const relAngle = Math.atan2(localRight, localFwd);

  let fireSide: 'port' | 'starboard' | null = null;
  const steadyDeck = Math.abs(self.roll) < 0.28; // Don't waste broadside while violently rolled > 16 deg!
  const inAmmoRange = enemyDist >= ammoSpec.minRange && enemyDist <= ammoSpec.maxRange * 0.96;

  if (steadyDeck && inAmmoRange) {
    if (Math.abs(relAngle - Math.PI * 0.5) <= 0.52 && self.reloadStarboard <= 0.01) {
      fireSide = 'starboard';
    } else if (Math.abs(relAngle + Math.PI * 0.5) <= 0.52 && self.reloadPort <= 0.01) {
      fireSide = 'port';
    }
  }

  // 4. RETREAT State when heavily damaged (>= 62% damage or >= 45% flooded)
  const criticallyDamaged = self.damage >= 0.62 || self.floodWater >= 0.45;
  if (criticallyDamaged) {
    // Run away from enemy, biasing strongly toward downwind vector for maximum escape speed!
    const awayX = -toEnemyX / enemyDist;
    const awayY = -toEnemyY / enemyDist;
    const fleeX = awayX * 0.65 + windVecX * 0.55 + avoidX * 0.9;
    const fleeY = awayY * 0.65 + windVecY * 0.55 + avoidY * 0.9;
    const fleeHeading = Math.atan2(fleeX, -fleeY);
    const diff = wrapAngle(fleeHeading - self.heading);
    return {
      state: 'RETREAT',
      desiredRudder: Math.max(-1, Math.min(1, diff * 1.85)),
      desiredSailSetting: 1.0, // Full canvas to escape!
      selectedAmmo: 'chain_shot', // Parting shot to slow pursuer!
      fireSide,
      nextWaypointIdx: self.waypointIdx,
    };
  }

  // 5. APPROACH vs BROADSIDE ENGAGEMENT (keeps ideal stand-off distance ~250..320m!)
  const idealStandOff = Math.min(315, ammoSpec.maxRange * 0.72);
  let targetHeading: number;
  let state: AiTacticalState;
  let sailSet = 0.82;

  // Prefer bringing whichever broadside is loaded (or fastest to reload) to bear!
  const preferStarboard = self.reloadStarboard <= self.reloadPort;
  const sideSign = preferStarboard ? 1 : -1;

  if (enemyDist > idealStandOff + 85) {
    state = 'APPROACH';
    // Approach at a 30-degree tack offset so we close range while keeping wind in sails & avoiding head-on ramming
    const bearingToEnemy = Math.atan2(toEnemyX, -toEnemyY);
    let approachH = bearingToEnemy - sideSign * 0.42;
    // Avoid sailing dead against the wind (tacking off by 42 deg if heading straight into wind!)
    const intoWindHeading = Math.atan2(-windVecX, windVecY);
    const windDiff = wrapAngle(approachH - intoWindHeading);
    if (Math.abs(windDiff) < 0.55) {
      approachH = intoWindHeading + (windDiff >= 0 ? 0.62 : -0.62);
    }
    targetHeading = Math.atan2(
      Math.sin(approachH) + avoidX * 0.7,
      -Math.cos(approachH) + avoidY * 0.7
    );
    sailSet = 0.92;
  } else {
    state = 'BROADSIDE';
    // Turn beam-on (90 deg perpendicular to enemy) while subtly steering outward if too close (< 185m) or inward if drifting out!
    const bearingToEnemy = Math.atan2(toEnemyX, -toEnemyY);
    const distError = (enemyDist - idealStandOff) / 140; // negative if too close, positive if slightly far
    const trimAngle = Math.max(-0.48, Math.min(0.48, distError * 0.45));
    const broadsideH = bearingToEnemy - sideSign * (Math.PI * 0.5 - trimAngle);
    targetHeading = Math.atan2(
      Math.sin(broadsideH) + avoidX * 0.8,
      -Math.cos(broadsideH) + avoidY * 0.8
    );
    // Battle sails (~65% canvas) for steady gun platform & tighter turning!
    sailSet = 0.65;
  }

  const headingErr = wrapAngle(targetHeading - self.heading);
  return {
    state,
    desiredRudder: Math.max(-1, Math.min(1, headingErr * 1.95)),
    desiredSailSetting: sailSet,
    selectedAmmo: chosenAmmo,
    fireSide,
    nextWaypointIdx: self.waypointIdx,
  };
}
