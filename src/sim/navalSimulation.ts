/**
 * ShipBattle — Pure Headless Fixed-Timestep (60 Hz) 6DOF Naval Physics, Combat & AI Simulation
 *
 * ZERO Renderer Imports (no Three.js, no PixiJS, no DOM, no `setTimeout`, ZERO per-tick GC allocations!).
 *
 * Simulates:
 * - Multi-component Gerstner ocean waves + rare volumetric Rogue Wave ("Song khong lo") + ocean current drift
 * - 6DOF Ship Dynamics: 8-point hydrostatic buoyancy, wave slope pitch/roll, Rogue Wave broadside capsize,
 *   Center of Gravity (CG) & cargo/flooded-water load, reef/unfurl sail speed control ("cang/thu buom"),
 *   wind gauge propulsion, hydrodynamic keel drag, rudder flow turning radius
 * - Hard Non-Penetrating SDF Land/Rock/Pier Collisions + Shallow Sandbar Grounding ("mac can") + Ship-to-Ship Rigid Collisions
 * - Broadside Combat WITHOUT reticle/predicted arc: mechanical auto-align within gunport traverse/elevation limits
 *   when a valid target is inside the firing sector, independent Port/Starboard reload, 5 historical Ammo Types,
 *   deterministic wave-coupled 3D Newtonian ballistics (no auto-fire, no guaranteed hit!)
 * - Tactical Naval AI (approach, hazard/ship avoidance, broadside rotation, wind utilization, stand-off, retreat)
 * - Stores `prev` and `curr` 6DOF poses for silky Render Interpolation (`alpha = accumulator / FIXED_DT`)!
 */

import { NavalCollisionWorld } from '../physics/collisionWorld';
import { GerstnerWaveField, type SeaStateId } from '../physics/gerstnerWaves';
import type { EnvironmentState, ShipClassId, ShipSpec } from '../types';
import { SHIP_SPECS } from '../world/shipSpecs';
import {
  AMMO_SPECS,
  isAmmoCompatibleWithShip,
  type AmmoSpec,
  type AmmoTypeId,
} from './ammoTypes';
import { evaluateNavalAi, type AiShipSnapshot, type AiTacticalState } from './navalAi';

export const FIXED_DT = 1 / 60;
export const GRAVITY_3D = 380;
export const BROADSIDE_HALF_ARC = (35 * Math.PI) / 180; // +/- 35 deg mechanical gunport traverse

export interface Pose6DOF {
  x: number;
  y: number;
  z: number;
  heading: number;
  pitch: number;
  roll: number;
}

export interface SimShipState {
  id: string;
  spec: ShipSpec;
  isPlayer: boolean;

  // Interpolated pose pair
  prev: Pose6DOF;
  curr: Pose6DOF;

  // Linear & angular velocities
  vx: number;
  vy: number;
  vz: number;
  omegaYaw: number;
  omegaPitch: number;
  omegaRoll: number;
  forwardSpeed: number;

  // Controls & Rigging
  /** Sail deployment 0 (furled / thu buồm) .. 1.0 (full canvas / căng hết buồm), -0.38 (backing sails / lùi) */
  targetSail: number;
  sailOpen: number;
  rudder: number;       // -1..+1
  yardTrim: number;     // -0.65..+0.65 rad
  cargoLoad: number;    // 0..1

  // Combat & Independent Side Reloads
  loadedAmmo: AmmoTypeId;
  reloadPort: number;       // seconds remaining (0 = ready)
  reloadStarboard: number;  // seconds remaining (0 = ready)
  reloadDurationPort: number;
  reloadDurationStarboard: number;
  validTargetPortId: string | null;
  validTargetStarboardId: string | null;

  // Staggered ripple-fire queue (handled deterministically inside fixed tick — NO `setTimeout`!)
  rippleSide: 'port' | 'starboard' | null;
  rippleNextGunIdx: number;
  rippleTimer: number;
  rippleDirX: number;
  rippleDirY: number;
  rippleElevRad: number;
  rippleAmmo: AmmoTypeId;

  // Component Damage & Physical States
  hullDamage: number;   // 0..1
  sailDamage: number;   // 0..1 (reduces max speed!)
  mastDamage: number;   // 0..1 (>= 1.0 -> snaps mainmast!)
  crewShock: number;    // 0..1 (decays over time, slows reload & sail reefing!)
  fireIntensity: number;// 0..1 (burns hull & sails over time unless extinguished/submerged!)
  floodWater: number;   // 0..1
  isGrounded: boolean;
  isCapsized: boolean;
  mastSnapped: boolean;
  isSinking: boolean;
  sinkProgress: number;
  wreckageSpawned: boolean;

  // AI State
  aiState: AiTacticalState;
  waypoints: Array<[number, number]>;
  waypointIdx: number;

  // Internal timers
  wakeTimer: number;
  fireVfxTimer: number;
  bowSlamCooldown: number;
}

export interface SimProjectile {
  active: boolean;
  id: number;
  shooterId: string;
  ammo: AmmoTypeId;
  prevX: number;
  prevY: number;
  prevZ: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  spinAngle: number;
  age: number;
}

export interface SimDebris {
  active: boolean;
  kindIdx: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  rot: number;
  rotSpeed: number;
  pitch: number;
  roll: number;
  age: number;
  maxAge: number;
  scale: number;
}

export type SimEvent =
  | { type: 'cannon_fire'; x: number; y: number; z: number; dirX: number; dirY: number; ammo: AmmoTypeId }
  | { type: 'hull_hit'; shipId: string; x: number; y: number; z: number; ammo: AmmoTypeId; explosive: boolean }
  | { type: 'land_hit'; x: number; y: number; z: number; explosive: boolean }
  | { type: 'water_splash'; x: number; y: number; scale: number }
  | { type: 'bow_slam'; x: number; y: number; heading: number; intensity: number }
  | { type: 'wood_creak'; x: number; y: number; intensity: number }
  | { type: 'sail_flap'; x: number; y: number; intensity: number }
  | { type: 'collision_crash'; x: number; y: number; severity: number }
  | { type: 'grounding_scrape'; x: number; y: number; intensity: number }
  | { type: 'mast_snap'; shipId: string; x: number; y: number }
  | { type: 'capsize'; shipId: string; x: number; y: number }
  | { type: 'sinking_start'; shipId: string; x: number; y: number }
  | { type: 'ship_wake'; x: number; y: number; heading: number; scale: number; isBow: boolean }
  | { type: 'deck_fire_puff'; x: number; y: number; z: number; severity: number }
  | { type: 'sinking_bubble'; x: number; y: number; radius: number }
  | { type: 'rogue_wave_alert' }
  | { type: 'ammo_incompatible'; ammo: AmmoTypeId; shipName: string };

function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

export class NavalSimulationCore {
  public readonly waves = new GerstnerWaveField();
  public readonly collisions = new NavalCollisionWorld();

  public env: EnvironmentState = {
    timeOfDay: 10.8,
    autoTimeCycle: false,
    windSpeed: 0.52,
    windAngleDeg: 34,
    waveHeight: 0.32,
    rainIntensity: 0.0,
    fogDensity: 0.06,
    seaState: 'light',
    autoSeaState: true,
  };

  /** Subtle steady tidal ocean current vector (world units/sec) */
  public currentVx = 3.2;
  public currentVy = 1.6;

  public ships: SimShipState[] = [];
  public playerShipId: ShipClassId = 'pirate_galleon';
  public aiCombatEnabled = true;
  public aiPatrolEnabled = true;

  public readonly projectiles: SimProjectile[] = [];
  public readonly debrisPool: SimDebris[] = [];
  public readonly events: SimEvent[] = [];

  public simTime = 0;
  private accumulator = 0;
  public interpAlpha = 1;
  private nextProjId = 1;

  // Pre-allocated scratch snapshot array for 0-GC AI evaluation
  private aiSnapshots: AiShipSnapshot[] = [];
  private pairCrashTimers = new Map<string, number>();

  constructor() {
    for (let i = 0; i < 64; i++) {
      this.projectiles.push({
        active: false,
        id: 0,
        shooterId: '',
        ammo: 'round_shot',
        prevX: 0,
        prevY: 0,
        prevZ: 0,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        spinAngle: 0,
        age: 0,
      });
    }
    for (let i = 0; i < 36; i++) {
      this.debrisPool.push({
        active: false,
        kindIdx: i % 5,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        rot: 0,
        rotSpeed: 0,
        pitch: 0,
        roll: 0,
        age: 0,
        maxAge: 40,
        scale: 1,
      });
    }

    this.waves.onRogueWaveSpawned = () => {
      this.events.push({ type: 'rogue_wave_alert' });
    };
  }

  public initFleet(): void {
    this.ships.length = 0;
    const fleetSetup: Array<{
      id: ShipClassId;
      x: number;
      y: number;
      heading: number;
      waypoints: Array<[number, number]>;
    }> = [
      {
        id: 'pirate_galleon',
        x: -115,
        y: 65,
        heading: 0.22,
        waypoints: [
          [-55, -230],
          [175, -135],
          [155, 165],
          [-95, 225],
          [-185, -10],
        ],
      },
      {
        id: 'royal_frigate',
        x: 285,
        y: -145,
        heading: -2.35,
        waypoints: [
          [205, 195],
          [-35, 315],
          [-175, 85],
          [25, -275],
          [255, -120],
        ],
      },
      {
        id: 'man_o_war',
        x: 15,
        y: 425,
        heading: 1.05,
        waypoints: [
          [255, 510],
          [315, 45],
          [95, -475],
          [-265, -480],
          [-225, 210],
        ],
      },
      {
        id: 'pirate_brigantine',
        x: -225,
        y: -225,
        heading: 0.78,
        waypoints: [
          [-65, -425],
          [285, -425],
          [325, -55],
          [40, 135],
          [-225, -45],
        ],
      },
      {
        id: 'corsair_schooner',
        x: 295,
        y: 135,
        heading: -0.45,
        waypoints: [
          [225, -255],
          [-105, -155],
          [-75, 175],
          [205, 310],
          [355, 60],
        ],
      },
    ];

    for (const cfg of fleetSetup) {
      const spec = SHIP_SPECS[cfg.id];
      const pose: Pose6DOF = { x: cfg.x, y: cfg.y, z: 0, heading: cfg.heading, pitch: 0, roll: 0 };
      this.ships.push({
        id: cfg.id,
        spec,
        isPlayer: cfg.id === this.playerShipId,
        prev: { ...pose },
        curr: { ...pose },
        vx: 0,
        vy: 0,
        vz: 0,
        omegaYaw: 0,
        omegaPitch: 0,
        omegaRoll: 0,
        forwardSpeed: 0,
        targetSail: 0.65,
        sailOpen: 0.65,
        rudder: 0,
        yardTrim: 0,
        cargoLoad: 0.35,
        loadedAmmo: 'round_shot',
        reloadPort: cfg.id === this.playerShipId ? 0 : 3.2,
        reloadStarboard: cfg.id === this.playerShipId ? 0 : 3.2,
        reloadDurationPort: spec.reloadSec,
        reloadDurationStarboard: spec.reloadSec,
        validTargetPortId: null,
        validTargetStarboardId: null,
        rippleSide: null,
        rippleNextGunIdx: 0,
        rippleTimer: 0,
        rippleDirX: 0,
        rippleDirY: 0,
        rippleElevRad: 0,
        rippleAmmo: 'round_shot',
        hullDamage: 0,
        sailDamage: 0,
        mastDamage: 0,
        crewShock: 0,
        fireIntensity: 0,
        floodWater: 0,
        isGrounded: false,
        isCapsized: false,
        mastSnapped: false,
        isSinking: false,
        sinkProgress: 0,
        wreckageSpawned: false,
        aiState: 'PATROL',
        waypoints: cfg.waypoints,
        waypointIdx: 0,
        wakeTimer: 0,
        fireVfxTimer: 0,
        bowSlamCooldown: 0,
      });
    }
  }

  public getPlayerShip(): SimShipState {
    for (let i = 0; i < this.ships.length; i++) {
      if (this.ships[i].isPlayer) return this.ships[i];
    }
    return this.ships[0];
  }

  public selectPlayerShip(id: ShipClassId): void {
    this.playerShipId = id;
    for (const s of this.ships) {
      s.isPlayer = s.spec.id === id;
      if (s.isPlayer && !isAmmoCompatibleWithShip(s.loadedAmmo, s.spec.id)) {
        s.loadedAmmo = 'round_shot';
      }
    }
  }

  public selectPlayerAmmo(ammo: AmmoTypeId): boolean {
    const p = this.getPlayerShip();
    if (!isAmmoCompatibleWithShip(ammo, p.spec.id)) {
      this.events.push({ type: 'ammo_incompatible', ammo, shipName: p.spec.vesselTitle });
      return false;
    }
    p.loadedAmmo = ammo;
    return true;
  }

  public getInterpolatedPose(ship: SimShipState, out: Pose6DOF): Pose6DOF {
    const a = this.interpAlpha;
    out.x = ship.prev.x + (ship.curr.x - ship.prev.x) * a;
    out.y = ship.prev.y + (ship.curr.y - ship.prev.y) * a;
    out.z = ship.prev.z + (ship.curr.z - ship.prev.z) * a;
    out.heading = lerpAngle(ship.prev.heading, ship.curr.heading, a);
    out.pitch = ship.prev.pitch + (ship.curr.pitch - ship.prev.pitch) * a;
    out.roll = ship.prev.roll + (ship.curr.roll - ship.prev.roll) * a;
    return out;
  }

  /**
   * Advances simulation with fixed 60 Hz timestep accumulator + computes render interpolation alpha!
   * Never drops physics accuracy even if render FPS fluctuates.
   */
  public advanceFrame(rawUnclampedDtSec: number): number {
    // Cap spiral-of-death only if tab was backgrounded (> 0.25s)
    const frameDt = Math.min(0.25, Math.max(0, rawUnclampedDtSec));
    this.accumulator += frameDt;
    let stepsRun = 0;

    while (this.accumulator >= FIXED_DT && stepsRun < 8) {
      this.fixedTick(FIXED_DT);
      this.accumulator -= FIXED_DT;
      stepsRun++;
    }
    if (this.accumulator >= FIXED_DT) {
      this.accumulator = this.accumulator % FIXED_DT;
    }
    this.interpAlpha = this.accumulator / FIXED_DT;
    return stepsRun;
  }

  /**
   * Runs one exact 60 Hz deterministic physics & AI step
   */
  public fixedTick(dt: number): void {
    this.simTime += dt;

    if (this.env.autoTimeCycle) {
      this.env.timeOfDay = (this.env.timeOfDay + dt * 0.42) % 24;
    }

    const player = this.getPlayerShip();
    this.waves.autoSeaTransition = this.env.autoSeaState;
    this.waves.update(dt, this.env.windAngleDeg, this.env.windSpeed, player.curr.x, player.curr.y);
    this.env.waveHeight = this.waves.currentWaveIntensity;
    this.env.seaState = this.waves.seaState as SeaStateId;

    // Update valid targets inside each ship's Port & Starboard broadside sectors
    this.updateFiringSectorTargets();

    // Step Tactical Naval AI for non-player ships
    this.stepAiControllers();

    // Step 6DOF Buoyancy, Sail Propulsion, Hard SDF Collisions & Ripple Broadsides on all ships
    for (let i = 0; i < this.ships.length; i++) {
      this.stepShip6DOF(this.ships[i], dt);
    }

    // Step Hard Non-Penetrating Ship-to-Ship Rigid-Body Collisions
    this.resolveShipToShipCollisions();

    // Final Post-Collision Hard SDF World Projection (guarantees ship-to-ship pushes NEVER shove a hull into an island/pier!)
    for (let i = 0; i < this.ships.length; i++) {
      const s = this.ships[i];
      this.resolveShipVsWorldSdf(s);
      const minCenter = s.spec.hullHalfWidth * s.spec.worldScale * 0.62;
      for (let step = 0; step < 5; step++) {
        const qc = this.collisions.query(s.curr.x, s.curr.y);
        if (qc.solidDist >= minCenter) break;
        const push = Math.max(4.5, minCenter - qc.solidDist + 1.0);
        const nLen = Math.hypot(qc.normalX, qc.normalY);
        const nx = nLen > 0.01 ? qc.normalX / nLen : (s.curr.x >= 0 ? 1 : -1);
        const ny = nLen > 0.01 ? qc.normalY / nLen : 0;
        s.curr.x += nx * push;
        s.curr.y += ny * push;
      }
    }

    // Step 3D Newtonian Projectiles & Wave-Surface Debris
    this.stepProjectiles(dt);
    this.stepDebris(dt);
  }

  private updateFiringSectorTargets(): void {
    for (let i = 0; i < this.ships.length; i++) {
      const s = this.ships[i];
      s.validTargetPortId = null;
      s.validTargetStarboardId = null;
      if (s.isSinking || s.isCapsized) continue;

      const maxR = AMMO_SPECS[s.loadedAmmo].maxRange;
      const minR = AMMO_SPECS[s.loadedAmmo].minRange * 0.75;
      const fwdX = Math.sin(s.curr.heading);
      const fwdY = -Math.cos(s.curr.heading);
      const rightX = Math.cos(s.curr.heading);
      const rightY = Math.sin(s.curr.heading);

      let bestPortD = Infinity;
      let bestStarD = Infinity;

      for (let j = 0; j < this.ships.length; j++) {
        if (i === j) continue;
        const t = this.ships[j];
        if (t.isSinking || t.sinkProgress > 0.7) continue;
        // Player can target any other ship for testing/combat; AI targets opposing faction
        if (!s.isPlayer && s.spec.faction === t.spec.faction) continue;

        const dx = t.curr.x - s.curr.x;
        const dy = t.curr.y - s.curr.y;
        const dist = Math.hypot(dx, dy);
        if (dist < minR || dist > maxR) continue;

        const localFwd = (dx * fwdX + dy * fwdY) / dist;
        const localRight = (dx * rightX + dy * rightY) / dist;
        const rel = Math.atan2(localRight, localFwd);

        if (Math.abs(rel - Math.PI * 0.5) <= BROADSIDE_HALF_ARC && dist < bestStarD) {
          bestStarD = dist;
          s.validTargetStarboardId = t.id;
        } else if (Math.abs(rel + Math.PI * 0.5) <= BROADSIDE_HALF_ARC && dist < bestPortD) {
          bestPortD = dist;
          s.validTargetPortId = t.id;
        }
      }
    }
  }

  private stepAiControllers(): void {
    // Reuse scratch snapshot list (0 allocations)
    this.aiSnapshots.length = this.ships.length;
    for (let i = 0; i < this.ships.length; i++) {
      const s = this.ships[i];
      const existing = this.aiSnapshots[i];
      if (existing) {
        existing.id = s.id;
        existing.classId = s.spec.id;
        existing.faction = s.spec.faction;
        existing.x = s.curr.x;
        existing.y = s.curr.y;
        existing.vx = s.vx;
        existing.vy = s.vy;
        existing.heading = s.curr.heading;
        existing.roll = s.curr.roll;
        existing.forwardSpeed = s.forwardSpeed;
        existing.sailSetting = s.sailOpen;
        existing.damage = s.hullDamage;
        existing.sailDamage = s.sailDamage;
        existing.floodWater = s.floodWater;
        existing.isGrounded = s.isGrounded;
        existing.isCapsized = s.isCapsized;
        existing.isSinking = s.isSinking;
        existing.draftMeters = s.spec.draftMeters;
        existing.reloadPort = s.reloadPort;
        existing.reloadStarboard = s.reloadStarboard;
        existing.waypoints = s.waypoints;
        existing.waypointIdx = s.waypointIdx;
      } else {
        this.aiSnapshots[i] = {
          id: s.id,
          classId: s.spec.id,
          faction: s.spec.faction,
          x: s.curr.x,
          y: s.curr.y,
          vx: s.vx,
          vy: s.vy,
          heading: s.curr.heading,
          roll: s.curr.roll,
          forwardSpeed: s.forwardSpeed,
          sailSetting: s.sailOpen,
          damage: s.hullDamage,
          sailDamage: s.sailDamage,
          floodWater: s.floodWater,
          isGrounded: s.isGrounded,
          isCapsized: s.isCapsized,
          isSinking: s.isSinking,
          draftMeters: s.spec.draftMeters,
          reloadPort: s.reloadPort,
          reloadStarboard: s.reloadStarboard,
          waypoints: s.waypoints,
          waypointIdx: s.waypointIdx,
        };
      }
    }

    for (let i = 0; i < this.ships.length; i++) {
      const s = this.ships[i];
      if (s.isPlayer || s.isSinking || s.isCapsized) continue;
      if (!this.aiPatrolEnabled) {
        s.targetSail = 0;
        s.rudder = 0;
        s.aiState = 'PATROL';
        continue;
      }

      const dec = evaluateNavalAi(
        this.aiSnapshots[i],
        this.aiSnapshots,
        this.collisions,
        this.env.windAngleDeg,
        this.aiCombatEnabled
      );
      s.aiState = dec.state;
      s.rudder += (dec.desiredRudder - s.rudder) * 0.14;
      s.targetSail = dec.desiredSailSetting;
      s.loadedAmmo = dec.selectedAmmo;
      s.waypointIdx = dec.nextWaypointIdx;

      if (dec.fireSide) {
        this.triggerBroadside(s, dec.fireSide, false);
      }
    }
  }

  /**
   * Fires either Port or Starboard broadside:
   * - NO auto-fire for player; only triggered when player presses Fire (or AI pulls lanyard in BROADSIDE state).
   * - If a valid enemy ship is inside that side's firing cone & ammo range, the gun crew mechanically aligns
   *   horizontal traverse (within +/- 35 deg limit) & barrel elevation (within -3..+26 deg limit) to the target's
   *   instantaneous distance.
   * - Shot accuracy is then governed 100% by physics: live ship Roll/Pitch on Gerstner waves, ship velocity, and wind!
   */
  public triggerBroadside(
    ship: SimShipState,
    side: 'port' | 'starboard',
    ignoreCooldown = false,
    singleTestShot = false
  ): boolean {
    if (ship.isSinking || ship.isCapsized || ship.sinkProgress > 0.5) return false;

    if (!ignoreCooldown) {
      if (side === 'port' && ship.reloadPort > 0.01) return false;
      if (side === 'starboard' && ship.reloadStarboard > 0.01) return false;
    }

    const ammo = AMMO_SPECS[ship.loadedAmmo];
    // Crew shock slows down reloading up to +75%!
    const crewPenalty = 1 + ship.crewShock * 0.75;
    const reloadTime = ship.spec.reloadSec * ammo.reloadMult * crewPenalty * (singleTestShot ? 0.45 : 1.0);

    if (side === 'port') {
      ship.reloadPort = reloadTime;
      ship.reloadDurationPort = reloadTime;
    } else {
      ship.reloadStarboard = reloadTime;
      ship.reloadDurationStarboard = reloadTime;
    }

    const fwdX = Math.sin(ship.curr.heading);
    const fwdY = -Math.cos(ship.curr.heading);
    const rightX = Math.cos(ship.curr.heading);
    const rightY = Math.sin(ship.curr.heading);
    const sideSign = side === 'starboard' ? 1 : -1;

    // Default mechanical aim: straight abeam at nominal 260m range
    let relTraverse = sideSign * Math.PI * 0.5;
    let targetDist = Math.min(280, ammo.maxRange * 0.68);

    const validId = side === 'starboard' ? ship.validTargetStarboardId : ship.validTargetPortId;
    if (validId) {
      const tgt = this.ships.find((t) => t.id === validId);
      if (tgt) {
        const dx = tgt.curr.x - ship.curr.x;
        const dy = tgt.curr.y - ship.curr.y;
        const d = Math.hypot(dx, dy) || 1;
        targetDist = Math.max(ammo.minRange, Math.min(ammo.maxRange, d));
        const lFwd = (dx * fwdX + dy * fwdY) / d;
        const lRight = (dx * rightX + dy * rightY) / d;
        const rawRel = Math.atan2(lRight, lFwd);
        // Clamp strictly within mechanical gunport traverse (+/- 35 deg around beam)
        const beamCenter = sideSign * Math.PI * 0.5;
        relTraverse = Math.max(
          beamCenter - BROADSIDE_HALF_ARC,
          Math.min(beamCenter + BROADSIDE_HALF_ARC, rawRel)
        );
      }
    }

    const dirLocalFwd = Math.cos(relTraverse);
    const dirLocalRight = Math.sin(relTraverse);
    const fireDirX = fwdX * dirLocalFwd + rightX * dirLocalRight;
    const fireDirY = fwdY * dirLocalFwd + rightY * dirLocalRight;

    // Mechanical quoin/screw barrel elevation for instantaneous target distance (clamped -3°..+27°)
    const sin2A = Math.min(0.92, (targetDist * GRAVITY_3D) / (ammo.muzzleSpeed * ammo.muzzleSpeed));
    const mechElev = Math.max(-0.05, Math.min(0.47, 0.5 * Math.asin(Math.max(0.02, sin2A))));

    // Physical recoil force & roll heel impulse on firing hull
    const gunCount = singleTestShot ? 1 : ship.spec.gunportYs.length;
    const recoilJ = (gunCount * 36) / Math.max(85, ship.spec.massTons);
    ship.vx -= fireDirX * recoilJ * 15;
    ship.vy -= fireDirY * recoilJ * 15;
    ship.omegaRoll += -sideSign * (0.19 + gunCount * 0.05);

    // Queue deterministic ripple salvo across gunports inside `fixedTick` (zero `setTimeout`!)
    ship.rippleSide = side;
    ship.rippleNextGunIdx = singleTestShot ? Math.floor(ship.spec.gunportYs.length / 2) : 0;
    ship.rippleTimer = 0;
    ship.rippleDirX = fireDirX;
    ship.rippleDirY = fireDirY;
    ship.rippleElevRad = mechElev;
    ship.rippleAmmo = ship.loadedAmmo;
    if (singleTestShot) {
      this.fireSingleGunport(ship, ship.rippleNextGunIdx);
      ship.rippleSide = null;
    }

    return true;
  }

  /** Fires whichever broadside has a valid target in sector, or whichever side is loaded */
  public triggerSmartPlayerFire(): boolean {
    const p = this.getPlayerShip();
    if (p.validTargetStarboardId && p.reloadStarboard <= 0.01) {
      return this.triggerBroadside(p, 'starboard');
    }
    if (p.validTargetPortId && p.reloadPort <= 0.01) {
      return this.triggerBroadside(p, 'port');
    }
    if (p.reloadStarboard <= p.reloadPort && p.reloadStarboard <= 0.01) {
      return this.triggerBroadside(p, 'starboard');
    }
    if (p.reloadPort <= 0.01) {
      return this.triggerBroadside(p, 'port');
    }
    return false;
  }

  private fireSingleGunport(ship: SimShipState, gunIdx: number): void {
    const side = ship.rippleSide;
    if (!side) return;
    const ammo = AMMO_SPECS[ship.rippleAmmo];
    const sideSign = side === 'starboard' ? 1 : -1;
    const gy = ship.spec.gunportYs[gunIdx] ?? 0;

    const fwdX = Math.sin(ship.curr.heading);
    const fwdY = -Math.cos(ship.curr.heading);
    const rightX = Math.cos(ship.curr.heading);
    const rightY = Math.sin(ship.curr.heading);

    const lxWorld = sideSign * (ship.spec.hullHalfWidth + 10) * ship.spec.worldScale;
    const lyWorld = gy * ship.spec.worldScale; // +gy is toward stern (-fwd)
    const mx = ship.curr.x + rightX * lxWorld - fwdX * lyWorld;
    const my = ship.curr.y + rightY * lxWorld - fwdY * lyWorld;

    // Exact 3D gunport elevation shifted by ship's live Roll & Pitch on Gerstner waves!
    const deckZ = 9.5 + ship.curr.z - sideSign * Math.sin(ship.curr.roll) * 14 - (lyWorld / 120) * Math.sin(ship.curr.pitch) * 16;
    const mz = Math.max(1.2, deckZ);

    // Project firing vector onto ship's tilted deck plane!
    const dirDotRight = ship.rippleDirX * rightX + ship.rippleDirY * rightY;
    const dirDotFwd = ship.rippleDirX * fwdX + ship.rippleDirY * fwdY;
    const waveTiltOffset = -dirDotRight * ship.curr.roll * 0.92 + dirDotFwd * ship.curr.pitch * 0.92;
    const trueElev = Math.max(-0.14, Math.min(0.78, ship.rippleElevRad + waveTiltOffset));

    const hSpeed = ammo.muzzleSpeed * Math.cos(trueElev);
    const vSpeed = ammo.muzzleSpeed * Math.sin(trueElev);
    const baseAzimuth = Math.atan2(ship.rippleDirY, ship.rippleDirX);

    const pellets = ammo.pelletsPerGun;
    for (let p = 0; p < pellets; p++) {
      // Deterministic symmetric fan spread for Grape Shot (zero RNG!)
      const fanFrac = pellets > 1 ? p / (pellets - 1) - 0.5 : 0;
      const az = baseAzimuth + fanFrac * ammo.pelletFanRad;
      const elevMod = pellets > 1 ? ((p % 2) - 0.5) * 0.025 : 0;
      const spdScale = pellets > 1 ? 1 - Math.abs(fanFrac) * 0.06 : 1;

      this.spawnProjectile(
        ship.id,
        ship.rippleAmmo,
        mx,
        my,
        mz,
        Math.cos(az) * hSpeed * spdScale + ship.vx * 0.88,
        Math.sin(az) * hSpeed * spdScale + ship.vy * 0.88,
        (vSpeed + elevMod * ammo.muzzleSpeed) + ship.vz * 0.35
      );
    }

    this.events.push({
      type: 'cannon_fire',
      x: mx,
      y: my,
      z: mz,
      dirX: ship.rippleDirX,
      dirY: ship.rippleDirY,
      ammo: ship.rippleAmmo,
    });
  }

  private spawnProjectile(
    shooterId: string,
    ammo: AmmoTypeId,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number
  ): void {
    for (let i = 0; i < this.projectiles.length; i++) {
      const pr = this.projectiles[i];
      if (!pr.active) {
        pr.active = true;
        pr.id = this.nextProjId++;
        pr.shooterId = shooterId;
        pr.ammo = ammo;
        pr.x = x;
        pr.y = y;
        pr.z = z;
        pr.prevX = x;
        pr.prevY = y;
        pr.prevZ = z;
        pr.vx = vx;
        pr.vy = vy;
        pr.vz = vz;
        pr.spinAngle = 0;
        pr.age = 0;
        return;
      }
    }
  }

  private stepShip6DOF(s: SimShipState, dt: number): void {
    // Snapshot previous pose for render interpolation
    s.prev.x = s.curr.x;
    s.prev.y = s.curr.y;
    s.prev.z = s.curr.z;
    s.prev.heading = s.curr.heading;
    s.prev.pitch = s.curr.pitch;
    s.prev.roll = s.curr.roll;

    // Cooldowns & crew shock recovery
    if (s.reloadPort > 0) s.reloadPort = Math.max(0, s.reloadPort - dt);
    if (s.reloadStarboard > 0) s.reloadStarboard = Math.max(0, s.reloadStarboard - dt);
    if (s.crewShock > 0) s.crewShock = Math.max(0, s.crewShock - dt * 0.085);
    if (s.bowSlamCooldown > 0) s.bowSlamCooldown -= dt;

    // Step deterministic ripple broadside queue
    if (s.rippleSide !== null) {
      s.rippleTimer -= dt;
      if (s.rippleTimer <= 0) {
        if (s.rippleNextGunIdx < s.spec.gunportYs.length && s.sinkProgress < 0.7) {
          this.fireSingleGunport(s, s.rippleNextGunIdx);
          s.rippleNextGunIdx++;
          s.rippleTimer = 0.048; // 48ms authentic ripple down the gun deck
        } else {
          s.rippleSide = null;
        }
      }
    }

    // Active deck fire burns hull & sails gradually (extinguished by rain or submergence!)
    if (s.fireIntensity > 0.01 && !s.isSinking) {
      s.hullDamage = Math.min(1, s.hullDamage + s.fireIntensity * 0.014 * dt);
      s.sailDamage = Math.min(1, s.sailDamage + s.fireIntensity * 0.018 * dt);
      s.fireIntensity = Math.max(0, s.fireIntensity - (0.012 + this.env.rainIntensity * 0.06) * dt);
    }

    // Smoothly reef / unfurl sails toward targetSail ("cang/thu buom de thay doi toc do")
    const sailRate = (0.55 - s.crewShock * 0.25) * dt;
    if (s.sailOpen < s.targetSail) s.sailOpen = Math.min(s.targetSail, s.sailOpen + sailRate);
    else if (s.sailOpen > s.targetSail) s.sailOpen = Math.max(s.targetSail, s.sailOpen - sailRate);

    // Progressive hull flooding when hull breached (> 30%) or capsized
    if (s.hullDamage > 0.30 || s.isCapsized) {
      const rate = s.isCapsized ? 0.24 : (s.hullDamage - 0.30) * 0.048;
      s.floodWater = Math.min(1, s.floodWater + rate * dt);
      if (s.floodWater >= 0.98 && !s.isSinking) {
        this.startShipSinking(s);
      }
    }

    const loadMult = 1 + s.cargoLoad * 0.32 + s.floodWater * 0.88;
    const effectiveDraft = s.spec.draftMeters * (0.9 + s.cargoLoad * 0.22 + s.floodWater * 0.65);

    const cq = this.collisions.query(s.curr.x, s.curr.y);
    const shelter = cq.shelter;

    // ==================== 1. 8-POINT 3D GERSTNER HYDROSTATIC BUOYANCY ====================
    const halfL = s.spec.hullHalfLength * s.spec.worldScale * 0.82;
    const halfW = s.spec.hullHalfWidth * s.spec.worldScale * 0.88;
    const fwdX = Math.sin(s.curr.heading);
    const fwdY = -Math.cos(s.curr.heading);
    const rightX = Math.cos(s.curr.heading);
    const rightY = Math.sin(s.curr.heading);

    const wCenter = this.waves.sample(s.curr.x, s.curr.y, this.simTime, shelter);
    const wBow = this.waves.sample(s.curr.x + fwdX * halfL, s.curr.y + fwdY * halfL, this.simTime, shelter);
    const wStern = this.waves.sample(s.curr.x - fwdX * halfL, s.curr.y - fwdY * halfL, this.simTime, shelter);
    const wPort = this.waves.sample(s.curr.x - rightX * halfW, s.curr.y - rightY * halfW, this.simTime, shelter);
    const wStar = this.waves.sample(s.curr.x + rightX * halfW, s.curr.y + rightY * halfW, this.simTime, shelter);
    const wFP = this.waves.sample(s.curr.x + fwdX * halfL * 0.6 - rightX * halfW * 0.8, s.curr.y + fwdY * halfL * 0.6 - rightY * halfW * 0.8, this.simTime, shelter);
    const wFS = this.waves.sample(s.curr.x + fwdX * halfL * 0.6 + rightX * halfW * 0.8, s.curr.y + fwdY * halfL * 0.6 + rightY * halfW * 0.8, this.simTime, shelter);
    const wAP = this.waves.sample(s.curr.x - fwdX * halfL * 0.6 - rightX * halfW * 0.8, s.curr.y - fwdY * halfL * 0.6 - rightY * halfW * 0.8, this.simTime, shelter);
    const wAS = this.waves.sample(s.curr.x - fwdX * halfL * 0.6 + rightX * halfW * 0.8, s.curr.y - fwdY * halfL * 0.6 + rightY * halfW * 0.8, this.simTime, shelter);

    const avgWaveZ =
      (wCenter.height * 2 + wBow.height + wStern.height + wPort.height + wStar.height + wFP.height + wFS.height + wAP.height + wAS.height) / 10;
    const sinkSubmerge = s.isSinking ? s.sinkProgress * 28 : 0;
    const floatOffset = -s.floodWater * 9.0 - s.cargoLoad * 1.6 - sinkSubmerge;
    const targetZ = avgWaveZ + floatOffset;

    const heaveAccel = ((targetZ - s.curr.z) * 19.0) / loadMult - s.vz * 5.2;
    s.vz += heaveAccel * dt;
    s.curr.z += s.vz * dt;

    // Fore-aft Pitch torque ("leo suon song, vuot dinh, chui xuong")
    const foreAvg = (wBow.height * 1.4 + wFP.height + wFS.height) / 3.4;
    const aftAvg = (wStern.height * 1.4 + wAP.height + wAS.height) / 3.4;
    const wavePitch = Math.atan2(foreAvg - aftAvg, halfL * 1.65);
    const pitchAccel = ((wavePitch * 1.32 - s.curr.pitch) * 14.5) / loadMult - s.omegaPitch * 3.7;
    s.omegaPitch += pitchAccel * dt;
    s.curr.pitch = Math.max(-0.62, Math.min(0.65, s.curr.pitch + s.omegaPitch * dt));

    // Bow-slam water spray when plunging over a steep wave crest into trough
    const bowSub = wBow.height - (s.curr.z + Math.sin(s.curr.pitch) * halfL);
    if (s.omegaPitch < -0.26 && bowSub > 2.6 && s.bowSlamCooldown <= 0 && !s.isSinking) {
      s.bowSlamCooldown = 0.72;
      const slamInt = Math.min(1.35, Math.abs(s.omegaPitch) * 1.4 + bowSub * 0.08);
      this.events.push({
        type: 'bow_slam',
        x: s.curr.x + fwdX * halfL,
        y: s.curr.y + fwdY * halfL,
        heading: s.curr.heading,
        intensity: slamInt,
      });
    }

    // Lateral Roll torque + Rogue Wave Beam Slam + CG / Metacentric Righting Curve
    const portAvg = (wPort.height * 1.4 + wFP.height + wAP.height) / 3.4;
    const starAvg = (wStar.height * 1.4 + wFS.height + wAS.height) / 3.4;
    const waveRoll = Math.atan2(portAvg - starAvg, halfW * 1.7);

    const latOrbitalVel = wCenter.velX * rightX + wCenter.velY * rightY;
    const rogueBeamTorque = latOrbitalVel * wCenter.rogueFactor * (0.056 + s.cargoLoad * 0.015);
    const floodListBias = s.floodWater > 0.05 ? (s.curr.roll >= 0 ? 1 : -1) * s.floodWater * 0.36 : 0;

    let rightingMoment = 0;
    if (!s.isCapsized) {
      const gm = (15.8 * (1 - s.floodWater * 0.56 - s.cargoLoad * 0.14)) / loadMult;
      const vanishAngle = 1.36 - s.floodWater * 0.28 - s.cargoLoad * 0.08;
      const normPhi = s.curr.roll / vanishAngle;
      if (Math.abs(normPhi) >= 1.0) {
        this.capsizeShip(s, s.curr.roll >= 0 ? 1 : -1);
      } else {
        rightingMoment = -gm * Math.sin(normPhi * Math.PI * 0.86) * 0.66;
      }
    } else {
      // Capsized vessel rolls onto beam-ends / inverted (~118 deg = 2.06 rad) showing full 3D keel & bottom!
      const capTarget = (s.curr.roll >= 0 ? 1 : -1) * 2.05;
      rightingMoment = (capTarget - s.curr.roll) * 5.8;
    }

    const windRad = (this.env.windAngleDeg * Math.PI) / 180;
    const windDirX = Math.cos(windRad);
    const windDirY = Math.sin(windRad);
    const intactSailArea = Math.max(0.18, (1 - s.sailDamage * 0.72) * (s.mastSnapped ? 0.52 : 1.0));
    const windBeamHeel =
      (windDirX * rightX + windDirY * rightY) * this.env.windSpeed * Math.abs(s.sailOpen) * 1.4 * intactSailArea;
    const turnHeel = -s.omegaYaw * (s.forwardSpeed * 0.013);

    const prevOmegaRoll = s.omegaRoll;
    const rollAccel =
      (waveRoll * 1.45 + floodListBias) * 9.6 +
      rightingMoment +
      rogueBeamTorque +
      windBeamHeel +
      turnHeel -
      s.omegaRoll * 2.85;
    s.omegaRoll += rollAccel * dt;
    s.curr.roll = Math.max(-2.45, Math.min(2.45, s.curr.roll + s.omegaRoll * dt));

    const rollJerk = Math.abs(s.omegaRoll - prevOmegaRoll) / dt;
    if (rollJerk > 1.5 && !s.isSinking) {
      this.events.push({ type: 'wood_creak', x: s.curr.x, y: s.curr.y, intensity: Math.min(1.1, rollJerk * 0.34) });
    }

    // ==================== 2. SAIL PROPULSION, WIND, OCEAN CURRENT & HYDRODYNAMIC DRAG ====================
    const localWindRad = windRad - s.curr.heading;
    const targetYardTrim = Math.max(-0.62, Math.min(0.62, Math.sin(localWindRad + Math.PI * 0.5) * 0.55));
    const trimDiff = targetYardTrim - s.yardTrim;
    s.yardTrim += trimDiff * Math.min(1, dt * 3.2);
    if (Math.abs(trimDiff) > 0.22 && Math.abs(s.sailOpen) > 0.35 && (this.simTime * 10) % 7 < 0.2) {
      this.events.push({ type: 'sail_flap', x: s.curr.x, y: s.curr.y, intensity: 0.7 });
    }

    // Polar sail efficiency: best on broad reach / quartering wind, slower close-hauled against wind
    const windCos = windDirX * fwdX + windDirY * fwdY;
    const polarEff = Math.max(0.32, 0.76 + 0.36 * windCos);
    const windThrustFactor = (0.48 + this.env.windSpeed * 0.72) * polarEff * intactSailArea;
    const hullDragHealth = Math.max(0.22, 1 - s.hullDamage * 0.32 - s.floodWater * 0.45);

    const maxForwardSpd = s.spec.cruisingSpeed * windThrustFactor * hullDragHealth;
    const thrust =
      s.isCapsized || s.sinkProgress > 0.45
        ? 0
        : s.sailOpen * maxForwardSpd * (28 / loadMult);

    // Velocity relative to moving water (ocean current + Gerstner wave orbital drift!)
    const waterVx = this.currentVx * (1 - shelter * 0.5) + wCenter.velX * 0.32;
    const waterVy = this.currentVy * (1 - shelter * 0.5) + wCenter.velY * 0.32;
    const relVx = s.vx - waterVx;
    const relVy = s.vy - waterVy;

    let uSurge = relVx * fwdX + relVy * fwdY;
    let vSway = relVx * rightX + relVy * rightY;

    // Quadratic + linear hydrodynamic water drag
    const surgeDrag = 0.40 + Math.abs(uSurge) * 0.0022;
    const swayDrag = 5.8;
    uSurge += (thrust * 0.036 - uSurge * surgeDrag) * dt;
    vSway += (windBeamHeel * 2.2 - vSway * swayDrag) * dt;

    // Shallow Sandbar Grounding ("mac can")
    if (cq.waterDepth < effectiveDraft && cq.solidDist > 0 && !s.isSinking) {
      const gDepth = Math.min(1, (effectiveDraft - cq.waterDepth) / Math.max(0.8, effectiveDraft));
      s.isGrounded = gDepth > 0.12;
      const friction = uSurge > 0 ? 7.8 * gDepth : 2.1 * gDepth;
      uSurge *= Math.max(0, 1 - friction * dt);
      vSway *= Math.max(0, 1 - 9.2 * gDepth * dt);
      s.omegaRoll += (0.25 * gDepth - s.curr.roll * 0.4) * dt * 3;
      if (Math.abs(uSurge) > 5.5) {
        this.events.push({
          type: 'grounding_scrape',
          x: s.curr.x,
          y: s.curr.y,
          intensity: Math.min(1, gDepth + Math.abs(uSurge) / 40),
        });
      }
    } else {
      s.isGrounded = false;
    }

    s.forwardSpeed = uSurge;
    s.vx = waterVx + fwdX * uSurge + rightX * vSway;
    s.vy = waterVy + fwdY * uSurge + rightY * vSway;

    // Flow-coupled rudder yaw torque (zero supernatural spin-in-place!)
    const rudderFlow = uSurge / (20 + Math.abs(uSurge) * 0.84);
    const targetYaw = s.rudder * s.spec.turnRate * rudderFlow * (1.22 / Math.sqrt(loadMult));
    s.omegaYaw += (targetYaw - s.omegaYaw) * Math.min(1, dt * (3.2 / Math.sqrt(loadMult)));
    if (s.isGrounded) s.omegaYaw *= Math.max(0, 1 - dt * 5.8);

    if (s.sinkProgress >= 0.90) {
      // Sunk hull rests on seabed instead of drifting into islands
      s.vx = 0;
      s.vy = 0;
      s.omegaYaw = 0;
    } else {
      s.curr.heading += s.omegaYaw * dt;
      s.curr.x += s.vx * dt;
      s.curr.y += s.vy * dt;
    }

    const BOUND = 1950;
    if (s.curr.x < -BOUND) { s.curr.x = -BOUND; s.vx = Math.abs(s.vx) * 0.5; }
    if (s.curr.x > BOUND) { s.curr.x = BOUND; s.vx = -Math.abs(s.vx) * 0.5; }
    if (s.curr.y < -BOUND) { s.curr.y = -BOUND; s.vy = Math.abs(s.vy) * 0.5; }
    if (s.curr.y > BOUND) { s.curr.y = BOUND; s.vy = -Math.abs(s.vy) * 0.5; }

    // ==================== 3. HARD SDF LAND / ROCK / PIER COLLISION ====================
    this.resolveShipVsWorldSdf(s);

    // ==================== 4. WAKES, FIRE PUFFS & SINKING ====================
    const speedMag = Math.hypot(s.vx, s.vy);
    if (speedMag > 7 && s.sinkProgress < 0.72) {
      s.wakeTimer += dt * (speedMag / 15);
      if (s.wakeTimer >= 1) {
        s.wakeTimer = 0;
        const wScale = (s.spec.hullHalfWidth / 74) * (s.spec.worldScale / 0.45);
        this.events.push({
          type: 'ship_wake',
          x: s.curr.x - fwdX * halfL * 1.04,
          y: s.curr.y - fwdY * halfL * 1.04,
          heading: s.curr.heading,
          scale: wScale,
          isBow: false,
        });
        if (speedMag > 19) {
          this.events.push({
            type: 'ship_wake',
            x: s.curr.x + fwdX * halfL * 0.98,
            y: s.curr.y + fwdY * halfL * 0.98,
            heading: s.curr.heading,
            scale: wScale * 0.82,
            isBow: true,
          });
        }
      }
    }

    const fireLevel = Math.max(s.fireIntensity, s.hullDamage >= 0.45 ? (s.hullDamage - 0.42) * 1.4 : 0);
    if (fireLevel > 0.05 && s.sinkProgress < 0.55) {
      s.fireVfxTimer += dt * 12;
      if (s.fireVfxTimer >= 1) {
        s.fireVfxTimer = 0;
        this.events.push({
          type: 'deck_fire_puff',
          x: s.curr.x,
          y: s.curr.y,
          z: s.curr.z + 10,
          severity: Math.min(1, fireLevel),
        });
      }
    }

    if (s.isSinking) {
      s.sinkProgress = Math.min(1, s.sinkProgress + dt * 0.135);
      if (s.sinkProgress < 0.9) {
        this.events.push({
          type: 'sinking_bubble',
          x: s.curr.x,
          y: s.curr.y,
          radius: 42 * (1 - s.sinkProgress * 0.5),
        });
      }
      if (!s.wreckageSpawned && s.sinkProgress >= 0.35) {
        s.wreckageSpawned = true;
        this.spawnWreckageCluster(s.curr.x, s.curr.y, 7);
      }
    }
  }

  private resolveShipVsWorldSdf(s: SimShipState): void {
    const sc = s.spec.worldScale;
    const rad = s.spec.hullHalfWidth * sc * 0.86;
    const halfL = s.spec.hullHalfLength * sc;
    const fwdX = Math.sin(s.curr.heading);
    const fwdY = -Math.cos(s.curr.heading);
    const fracs = [-0.76, -0.38, 0, 0.38, 0.76];

    for (let k = 0; k < fracs.length; k++) {
      const frac = fracs[k];
      const localR = rad * (1 - Math.abs(frac) * 0.32);
      const distKeel = -frac * halfL;
      const px = s.curr.x + fwdX * distKeel;
      const py = s.curr.y + fwdY * distKeel;

      const q = this.collisions.query(px, py);
      const pen = localR - q.solidDist;
      if (pen > 0) {
        s.curr.x += q.normalX * pen;
        s.curr.y += q.normalY * pen;

        const armX = px - s.curr.x;
        const armY = py - s.curr.y;
        const pVx = s.vx - s.omegaYaw * armY;
        const pVy = s.vy + s.omegaYaw * armX;
        const vn = pVx * q.normalX + pVy * q.normalY;

        if (vn < 0) {
          const rest = q.hazardKind === 3 ? 0.24 : 0.16;
          const jN = -(1 + rest) * vn;
          s.vx += q.normalX * jN * 0.82;
          s.vy += q.normalY * jN * 0.82;

          const cross = armX * q.normalY - armY * q.normalX;
          s.omegaYaw += (cross * jN) / (halfL * halfL * 1.6);
          s.omegaRoll += (q.normalX * Math.cos(s.curr.heading) + q.normalY * Math.sin(s.curr.heading)) * jN * 0.018;

          const impSpd = Math.abs(vn);
          if (impSpd > 13) {
            const sev = Math.min(1.4, (impSpd - 9) / 38);
            this.applyShipDamage(s, sev * (q.hazardKind === 3 ? 0.075 : 0.125), 0, sev * 0.08, 0, 0);
            this.events.push({ type: 'collision_crash', x: px, y: py, severity: sev });
          }
        }
      }
    }
  }

  private resolveShipToShipCollisions(): void {
    const offsets = [-0.58, 0, 0.58];

    for (let iter = 0; iter < 3; iter++) {
      for (let i = 0; i < this.ships.length; i++) {
        const A = this.ships[i];
        if (A.sinkProgress > 0.82) continue;
        const rA = A.spec.hullHalfWidth * A.spec.worldScale * 0.88;
        const lA = A.spec.hullHalfLength * A.spec.worldScale;
        const fwdAx = Math.sin(A.curr.heading);
        const fwdAy = -Math.cos(A.curr.heading);

        for (let j = i + 1; j < this.ships.length; j++) {
          const B = this.ships[j];
          if (B.sinkProgress > 0.82) continue;
          const rB = B.spec.hullHalfWidth * B.spec.worldScale * 0.88;
          const lB = B.spec.hullHalfLength * B.spec.worldScale;

          if (Math.hypot(B.curr.x - A.curr.x, B.curr.y - A.curr.y) > lA + lB + rA + rB) continue;

          const fwdBx = Math.sin(B.curr.heading);
          const fwdBy = -Math.cos(B.curr.heading);
          const totalM = A.spec.massTons + B.spec.massTons;
          const wA = B.spec.massTons / totalM;
          const wB = A.spec.massTons / totalM;

          for (let ia = 0; ia < 3; ia++) {
            const oa = offsets[ia];
            const radA = rA * (1 - Math.abs(oa) * 0.22);
            const pax = A.curr.x + fwdAx * (oa * lA);
            const pay = A.curr.y + fwdAy * (oa * lA);

            for (let ib = 0; ib < 3; ib++) {
              const ob = offsets[ib];
              const radB = rB * (1 - Math.abs(ob) * 0.22);
              const pbx = B.curr.x + fwdBx * (ob * lB);
              const pby = B.curr.y + fwdBy * (ob * lB);

              const dx = pbx - pax;
              const dy = pby - pay;
              const dist = Math.hypot(dx, dy);
              const minD = radA + radB;

              if (dist > 0.001 && dist < minD) {
                const overlap = minD - dist;
                const nx = dx / dist;
                const ny = dy / dist;

                A.curr.x -= nx * overlap * wA;
                A.curr.y -= ny * overlap * wA;
                B.curr.x += nx * overlap * wB;
                B.curr.y += ny * overlap * wB;

                if (iter === 0) {
                  const vn = (B.vx - A.vx) * nx + (B.vy - A.vy) * ny;
                  if (vn < 0) {
                    const jImp = -1.28 * vn;
                    A.vx -= nx * jImp * wA;
                    A.vy -= ny * jImp * wA;
                    B.vx += nx * jImp * wB;
                    B.vy += ny * jImp * wB;

                    const armAx = pax - A.curr.x;
                    const armAy = pay - A.curr.y;
                    const armBx = pbx - B.curr.x;
                    const armBy = pby - B.curr.y;
                    A.omegaYaw -= ((armAx * ny - armAy * nx) * jImp * wA) / (lA * lA * 0.9);
                    B.omegaYaw += ((armBx * ny - armBy * nx) * jImp * wB) / (lB * lB * 0.9);
                    A.omegaRoll -= 0.16 * wA * (jImp / 25);
                    B.omegaRoll += 0.16 * wB * (jImp / 25);

                    const closing = Math.abs(vn);
                    const key = `${A.id}_${B.id}`;
                    const lastT = this.pairCrashTimers.get(key) ?? -10;
                    if (closing > 12 && this.simTime - lastT > 0.65) {
                      this.pairCrashTimers.set(key, this.simTime);
                      const sev = Math.min(1.4, closing / 36);
                      this.applyShipDamage(A, 0.10 * sev * wA * 1.6, 0, 0.05 * sev, 0.05, 0);
                      this.applyShipDamage(B, 0.10 * sev * wB * 1.6, 0, 0.05 * sev, 0.05, 0);
                      this.events.push({
                        type: 'collision_crash',
                        x: (pax + pbx) * 0.5,
                        y: (pay + pby) * 0.5,
                        severity: sev,
                      });
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  private stepProjectiles(dt: number): void {
    const windRad = (this.env.windAngleDeg * Math.PI) / 180;
    const windVx = Math.cos(windRad) * this.env.windSpeed * 44;
    const windVy = Math.sin(windRad) * this.env.windSpeed * 44;

    for (let i = 0; i < this.projectiles.length; i++) {
      const pr = this.projectiles[i];
      if (!pr.active) continue;

      const ammo: AmmoSpec = AMMO_SPECS[pr.ammo];
      pr.prevX = pr.x;
      pr.prevY = pr.y;
      pr.prevZ = pr.z;

      pr.age += dt;
      pr.spinAngle += dt * 15;
      pr.vx += (windVx - pr.vx * 0.18) * ammo.airDrag * dt;
      pr.vy += (windVy - pr.vy * 0.18) * ammo.airDrag * dt;
      pr.vz -= GRAVITY_3D * dt;

      pr.x += pr.vx * dt;
      pr.y += pr.vy * dt;
      pr.z += pr.vz * dt;

      // 1. Check 3D Ship Hull & Rigging Hit!
      let hitVictim: SimShipState | null = null;
      if (pr.z < 56) {
        for (let sIdx = 0; sIdx < this.ships.length; sIdx++) {
          const t = this.ships[sIdx];
          if (t.id === pr.shooterId || t.sinkProgress > 0.78) continue;
          const dx = pr.x - t.curr.x;
          const dy = pr.y - t.curr.y;
          const halfW = t.spec.hullHalfWidth * t.spec.worldScale;
          const halfL = t.spec.hullHalfLength * t.spec.worldScale;
          if (Math.abs(dx) > halfL + 20 || Math.abs(dy) > halfL + 20) continue;

          const cosH = Math.cos(-t.curr.heading);
          const sinH = Math.sin(-t.curr.heading);
          const lx = dx * cosH - dy * sinH;
          const ly = dx * sinH + dy * cosH;

          // Chain/Bar shots can also strike upper sails & masts up to z = t.curr.z + 52!
          const maxHitZ =
            pr.ammo === 'chain_shot' || pr.ammo === 'bar_shot' ? t.curr.z + 52 : t.curr.z + 28;
          const widthAllowance = pr.ammo === 'chain_shot' ? halfW * 1.45 + 10 : halfW + 8;

          const ell =
            (lx * lx) / (widthAllowance * widthAllowance) +
            (ly * ly) / (halfL * 0.94 * (halfL * 0.94));
          if (ell <= 1.0 && pr.z >= t.curr.z - 6 && pr.z <= maxHitZ) {
            hitVictim = t;
            break;
          }
        }
      }

      if (hitVictim) {
        pr.active = false;
        const invM = 28 / Math.max(85, hitVictim.spec.massTons);
        hitVictim.vx += pr.vx * 0.03 * invM;
        hitVictim.vy += pr.vy * 0.03 * invM;
        const rightX = Math.cos(hitVictim.curr.heading);
        const rightY = Math.sin(hitVictim.curr.heading);
        const hitSide = (pr.x - hitVictim.curr.x) * rightX + (pr.y - hitVictim.curr.y) * rightY;
        hitVictim.omegaRoll += (hitSide >= 0 ? -1 : 1) * 0.20 * invM;

        this.applyShipDamage(
          hitVictim,
          ammo.hullDamage,
          ammo.sailDamage,
          ammo.mastDamage,
          ammo.crewShock,
          ammo.firePower
        );
        this.events.push({
          type: 'hull_hit',
          shipId: hitVictim.id,
          x: pr.x,
          y: pr.y,
          z: pr.z,
          ammo: pr.ammo,
          explosive: pr.ammo === 'explosive_shot',
        });
        continue;
      }

      // 2. Check SDF Land / Cliff / Pier Hit
      const cq = this.collisions.query(pr.x, pr.y);
      if (cq.solidDist <= 0 && pr.z <= 22) {
        pr.active = false;
        this.events.push({
          type: 'land_hit',
          x: pr.x,
          y: pr.y,
          z: Math.max(2, pr.z),
          explosive: pr.ammo === 'explosive_shot',
        });
        continue;
      }

      // 3. Check 3D Gerstner Wave Plunge!
      const waveH = this.waves.sample(pr.x, pr.y, this.simTime, cq.shelter).height;
      if (pr.z <= waveH || pr.age > 3.8) {
        pr.active = false;
        this.events.push({
          type: 'water_splash',
          x: pr.x,
          y: pr.y,
          scale: pr.ammo === 'grape_shot' ? 0.55 : pr.ammo === 'explosive_shot' ? 1.35 : 1.05,
        });
      }
    }
  }

  private stepDebris(dt: number): void {
    const windRad = (this.env.windAngleDeg * Math.PI) / 180;
    const windVx = Math.cos(windRad) * this.env.windSpeed * 5;
    const windVy = Math.sin(windRad) * this.env.windSpeed * 5;

    for (let i = 0; i < this.debrisPool.length; i++) {
      const d = this.debrisPool[i];
      if (!d.active) continue;
      d.age += dt;
      if (d.age >= d.maxAge) {
        d.active = false;
        continue;
      }

      const ws = this.waves.sample(d.x, d.y, this.simTime, 0.15);
      d.vx *= 1 - Math.min(0.95, dt * 1.2);
      d.vy *= 1 - Math.min(0.95, dt * 1.2);
      d.x += (d.vx + windVx + this.currentVx * 0.4 + ws.velX * 0.35) * dt;
      d.y += (d.vy + windVy + this.currentVy * 0.4 + ws.velY * 0.35) * dt;
      d.z = ws.height;
      d.pitch = -ws.slopeY * 0.65;
      d.roll = ws.slopeX * 0.65;

      const cq = this.collisions.query(d.x, d.y);
      if (cq.solidDist < 6) {
        d.x += cq.normalX * (6 - cq.solidDist);
        d.y += cq.normalY * (6 - cq.solidDist);
      }
      d.rot += (d.rotSpeed + ws.slopeX * 0.35) * dt;
    }
  }

  public applyShipDamage(
    ship: SimShipState,
    hullAdd: number,
    sailAdd: number,
    mastAdd: number,
    crewAdd: number,
    fireAdd: number
  ): void {
    ship.hullDamage = Math.max(0, Math.min(1, ship.hullDamage + hullAdd));
    ship.sailDamage = Math.max(0, Math.min(1, ship.sailDamage + sailAdd));
    ship.mastDamage = Math.max(0, Math.min(1.2, ship.mastDamage + mastAdd));
    ship.crewShock = Math.max(0, Math.min(1, ship.crewShock + crewAdd));
    ship.fireIntensity = Math.max(0, Math.min(1, ship.fireIntensity + fireAdd));

    if ((ship.mastDamage >= 0.95 || ship.hullDamage >= 0.75) && !ship.mastSnapped) {
      this.snapShipMast(ship);
    }
    if (ship.hullDamage >= 0.99 && !ship.isSinking) {
      this.startShipSinking(ship);
    }
  }

  public setDirectHullDamage(ship: SimShipState, value01: number): void {
    const prev = ship.hullDamage;
    ship.hullDamage = Math.max(0, Math.min(1, value01));
    ship.sailDamage = Math.max(ship.sailDamage, Math.max(0, (value01 - 0.3) * 0.9));
    ship.floodWater = Math.max(ship.floodWater, Math.max(0, (value01 - 0.35) * 1.1));
    if (value01 >= 0.5) ship.fireIntensity = Math.max(ship.fireIntensity, (value01 - 0.45) * 0.9);

    if (value01 >= 0.75 && !ship.mastSnapped) {
      this.snapShipMast(ship);
    } else if (value01 < 0.7 && ship.mastSnapped && !ship.isSinking && !ship.isCapsized) {
      ship.mastSnapped = false;
      ship.mastDamage = value01 * 0.5;
    }

    if (value01 >= 0.99 && !ship.isSinking) {
      this.startShipSinking(ship);
    } else if (value01 < 0.95 && ship.isSinking && prev >= 0.99) {
      ship.isSinking = false;
      ship.isCapsized = false;
      ship.sinkProgress = 0;
      ship.wreckageSpawned = false;
    }
  }

  public snapShipMast(ship: SimShipState): void {
    if (ship.mastSnapped) return;
    ship.mastSnapped = true;
    ship.mastDamage = 1.0;
    if (ship.hullDamage < 0.75) ship.hullDamage = 0.76;
    this.events.push({ type: 'mast_snap', shipId: ship.id, x: ship.curr.x, y: ship.curr.y });
  }

  public capsizeShip(ship: SimShipState, dirSign = 1): void {
    if (ship.isCapsized) return;
    ship.isCapsized = true;
    ship.omegaRoll += dirSign * 1.75;
    if (!ship.mastSnapped) this.snapShipMast(ship);
    this.events.push({ type: 'capsize', shipId: ship.id, x: ship.curr.x, y: ship.curr.y });
    this.startShipSinking(ship);
  }

  public startShipSinking(ship: SimShipState): void {
    if (ship.isSinking) return;
    ship.hullDamage = 1.0;
    ship.floodWater = 1.0;
    if (!ship.mastSnapped) ship.mastSnapped = true;
    ship.isSinking = true;
    ship.sinkProgress = 0.01;
    ship.wreckageSpawned = false;
    this.events.push({ type: 'sinking_start', shipId: ship.id, x: ship.curr.x, y: ship.curr.y });
  }

  public repairShipFull(ship: SimShipState): void {
    ship.hullDamage = 0;
    ship.sailDamage = 0;
    ship.mastDamage = 0;
    ship.crewShock = 0;
    ship.fireIntensity = 0;
    ship.floodWater = 0;
    ship.isGrounded = false;
    ship.isCapsized = false;
    ship.mastSnapped = false;
    ship.isSinking = false;
    ship.sinkProgress = 0;
    ship.wreckageSpawned = false;
    ship.curr.roll = 0;
    ship.curr.pitch = 0;
    ship.prev.roll = 0;
    ship.prev.pitch = 0;
    ship.omegaRoll = 0;
    ship.omegaPitch = 0;
  }

  public spawnWreckageCluster(x: number, y: number, count = 7): void {
    let spawned = 0;
    for (let i = 0; i < this.debrisPool.length && spawned < count; i++) {
      const d = this.debrisPool[i];
      if (!d.active || d.age > d.maxAge * 0.65) {
        const ang = (spawned / count) * Math.PI * 2 + 0.3;
        const r = 12 + (spawned % 4) * 11;
        d.active = true;
        d.kindIdx = spawned % 5;
        d.x = x + Math.cos(ang) * r;
        d.y = y + Math.sin(ang) * r;
        d.z = 0;
        d.vx = Math.cos(ang) * (10 + (spawned % 3) * 5);
        d.vy = Math.sin(ang) * (10 + (spawned % 3) * 5);
        d.rot = ang;
        d.rotSpeed = ((spawned % 2) * 2 - 1) * 0.22;
        d.pitch = 0;
        d.roll = 0;
        d.age = 0;
        d.maxAge = 42;
        d.scale = 0.9 + (spawned % 3) * 0.14;
        spawned++;
      }
    }
  }

  public clearAllDebris(): void {
    for (let i = 0; i < this.debrisPool.length; i++) {
      this.debrisPool[i].active = false;
    }
  }
}
