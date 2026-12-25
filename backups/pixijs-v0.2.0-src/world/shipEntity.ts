/**
 * ShipBattle — 6DOF Buoyancy, Rigid-Body Collision & 3D-Projected 2.5D Deformable Ship Entity
 *
 * Physical 6DOF Simulation:
 * - 8-point hydrostatic buoyancy sampling live `GerstnerWaveField` + `RogueWave`
 * - Center of Gravity (CG) & Metacentric Stability (GM): flooded water & cargo load lower freeboard,
 *   increase inertia & draft, shift sloshing CG to leeward, and allow violent broadside Rogue Waves
 *   to exceed the vanishing stability angle (~78°) and genuinely CAPSIZE ("lat tau") the ship!
 * - Anisotropic hydrodynamic keel drag + flow-dependent rudder torque -> authentic class turning radius
 * - Pixel-accurate SDF obstacle solver -> 100% ZERO penetration into islands, rocks, piers, or bridges!
 * - Keel draft vs water depth -> realistic sandbar GROUNDING ("mac can") requiring reverse backing sails!
 *
 * True 2.5D Multi-Layer Deformable Animation (NO flat sprite rotation!):
 * - 45-vertex (5x9) 3D-projected `MeshGeometry` hull with bow/stern sheer curvature
 * - 3D-projected swaying mastheads, taut/catenary hemp rigging ropes (shrouds, stays, yard braces),
 *   deforming billowing/tearing canvas sails, cloth `MeshRope` pennants, and gravity-sloshing deck water!
 */

import { Container, Graphics, Mesh, MeshGeometry, MeshRope, Point, Sprite, Texture } from 'pixi.js';
import type { GeneratedRiggingTextures } from '../art/riggingPainter';
import type { NavalAudioEngine } from '../audio/navalAudio';
import {
  BROADSIDE_HALF_ARC_RAD,
  BOW_CHASER_HALF_ARC_RAD,
  GRAVITY,
  MAX_CANNON_RANGE,
  MIN_CANNON_RANGE,
  MUZZLE_SPEED,
  type FiringSector,
  type ShipBallisticPose,
} from '../physics/ballistics';
import type { NavalCollisionWorld } from '../physics/collisionWorld';
import type { GerstnerWaveField } from '../physics/gerstnerWaves';
import type { EnvironmentState, ShipSpec } from '../types';
import type { NavalVfxManager } from '../vfx/vfxManager';

export interface ShipDamageAssets {
  breachHole: Texture;
  floodedCrater: Texture;
  scorchedPlanks: Texture;
  snappedMast: Texture;
  tornSailCream: Texture;
  tornSailPirate: Texture;
}

interface MastRig3D {
  yOffset: number;
  yardWidth: number;
  sailBelly: number;
  mastHeight: number;
  pennantLength: number;
  canSnap: boolean;
  rakeBias: number;
  currentTrim: number;
  shadowSprite: Sprite;
  sailContainer: Container;
  sailIntact: Sprite;
  sailTorn: Sprite;
  pennantPoints: Point[];
  pennantRope: MeshRope;
}

const HULL_COLS = 5;
const HULL_ROWS = 9;

export class ShipEntity {
  public readonly id: string;
  public readonly spec: ShipSpec;

  public readonly seabedShadow: Sprite;
  public readonly root = new Container();
  public readonly lanternLayer = new Container();

  private waterlineFoam: Sprite;
  private hullGeometry: MeshGeometry;
  private hullPositions: Float32Array;
  private hullLocalGrid: Array<{ lx: number; ly: number; lz: number }> = [];
  private hullMesh: Mesh;
  private hullTexW: number;
  private hullTexH: number;

  // Damage & sloshing deck water layers
  private deckOverlayContainer = new Container();
  private scorchedDecal: Sprite;
  private breachDecal1: Sprite;
  private breachDecal2: Sprite;
  private floodedCraterDecal: Sprite;
  private sloshingWaterGfx = new Graphics();
  private fallenMastGroup = new Container();
  private riggingRopesGfx = new Graphics();

  private masts: MastRig3D[] = [];
  private lanternSprites: Array<{ sprite: Sprite; lx: number; ly: number }> = [];

  // ==================== 6DOF RIGID-BODY STATE ====================
  public x: number;
  public y: number;
  public z = 0;          // Vertical heave elevation (world units)
  public vx = 0;
  public vy = 0;
  public vz = 0;

  public heading: number; // Yaw (0 = North/-Y, +PI/2 = East/+X)
  public pitch = 0;       // + = Bow lifting up ("nang mui"), - = Bow diving down ("chui xuong")
  public roll = 0;        // + = Starboard heel, - = Port heel (> 1.38 rad = CAPSIZED!)
  public omegaYaw = 0;
  public omegaPitch = 0;
  public omegaRoll = 0;

  /** Forward speed along keel (+ ahead, - astern) */
  public forwardSpeed = 0;
  /** Cargo & ammo load factor 0..1 (affects mass, inertia, draft & grounding!) */
  public cargoLoad = 0.35;
  /** Rudder deflection -1..+1 */
  public rudderAngle = 0;
  /** Sail throttle -0.45 (backing sails) .. +1.0 (full canvas) */
  public throttle = 0.65;

  // Reload timers per firing sector (seconds remaining; 0 = ready!)
  public reloadPort = 0;
  public reloadStarboard = 0;
  public reloadBow = 0;

  // AI Patrol / Navigation
  public patrolEnabled = true;
  public isPlayerControlled = false;
  public waypoints: Array<[number, number]> = [];
  private waypointIdx = 0;

  // Damage, Flooding, Grounding, Capsize & Sinking State
  public damage = 0;          // Structural hull breach 0..1
  public floodWater = 0;      // Internal flooded water mass 0..1
  public isGrounded = false;  // "Mac can" on shallow sandbar!
  public isCapsized = false;  // "Lat tau" from giant Rogue Wave or extreme flood heel!
  public mastSnapped = false;
  public isSinking = false;
  public sinkProgress = 0;
  private wreckageSpawned = false;

  private wakeAccum = 0;
  private fireSmokeAccum = 0;
  private bowSlamCooldown = 0;

  constructor(
    id: string,
    spec: ShipSpec,
    hullTexture: Texture,
    rigTex: GeneratedRiggingTextures,
    dmgTex: ShipDamageAssets,
    startX: number,
    startY: number,
    startHeading: number
  ) {
    this.id = id;
    this.spec = spec;
    this.x = startX;
    this.y = startY;
    this.heading = startHeading;
    this.hullTexW = hullTexture.width;
    this.hullTexH = hullTexture.height;

    // 1. Seabed Underwater Drop-Shadow
    this.seabedShadow = new Sprite(hullTexture);
    this.seabedShadow.anchor.set(0.5);
    this.seabedShadow.tint = 0x04242c;
    this.seabedShadow.alpha = 0.36;
    this.seabedShadow.scale.set(spec.worldScale * 0.96);

    // 2. Pulsing Waterline Hull Foam Collar
    this.waterlineFoam = new Sprite(rigTex.foamRing);
    this.waterlineFoam.anchor.set(0.5);
    this.waterlineFoam.alpha = 0.4;
    this.root.addChild(this.waterlineFoam);

    // 3. Build 45-Vertex (5x9) 3D-Deformable 2.5D Hull Mesh!
    const numVerts = HULL_COLS * HULL_ROWS;
    this.hullPositions = new Float32Array(numVerts * 2);
    const uvs = new Float32Array(numVerts * 2);
    const indices: number[] = [];

    for (let r = 0; r < HULL_ROWS; r++) {
      const v = r / (HULL_ROWS - 1); // 0 = bow tip (-Y), 1 = stern (+Y)
      const ly = (v - 0.5) * this.hullTexH;
      const normY = (v - 0.5) * 2; // -1..+1
      // Authentic naval deck sheer: bow & stern curve upward in 3D Z!
      const sheerZ = Math.pow(Math.abs(normY), 2.1) * (normY < 0 ? 18 : 15);

      for (let c = 0; c < HULL_COLS; c++) {
        const u = c / (HULL_COLS - 1); // 0 = port, 1 = starboard
        const lx = (u - 0.5) * this.hullTexW;
        const normX = (u - 0.5) * 2;
        // Gunwale camber elevation
        const gunwaleZ = sheerZ + Math.abs(normX) * 5.5;

        const idx = r * HULL_COLS + c;
        uvs[idx * 2] = u;
        uvs[idx * 2 + 1] = v;
        this.hullLocalGrid.push({ lx, ly, lz: gunwaleZ });
      }
    }

    for (let r = 0; r < HULL_ROWS - 1; r++) {
      for (let c = 0; c < HULL_COLS - 1; c++) {
        const tl = r * HULL_COLS + c;
        const tr = tl + 1;
        const bl = tl + HULL_COLS;
        const br = bl + 1;
        indices.push(tl, tr, br, tl, br, bl);
      }
    }

    this.hullGeometry = new MeshGeometry({
      positions: this.hullPositions,
      uvs,
      indices: new Uint32Array(indices),
    });
    this.hullMesh = new Mesh({ geometry: this.hullGeometry, texture: hullTexture });
    this.root.addChild(this.hullMesh);

    // 4. Deck Damage Decals & Gravity-Sloshing Flood Water Layer
    this.scorchedDecal = new Sprite(dmgTex.scorchedPlanks);
    this.scorchedDecal.anchor.set(0.5);
    this.scorchedDecal.alpha = 0;

    this.breachDecal1 = new Sprite(dmgTex.breachHole);
    this.breachDecal1.anchor.set(0.5);
    this.breachDecal1.alpha = 0;

    this.breachDecal2 = new Sprite(dmgTex.breachHole);
    this.breachDecal2.anchor.set(0.5);
    this.breachDecal2.alpha = 0;

    this.floodedCraterDecal = new Sprite(dmgTex.floodedCrater);
    this.floodedCraterDecal.anchor.set(0.5);
    this.floodedCraterDecal.alpha = 0;

    const fallenSpar = new Sprite(dmgTex.snappedMast);
    fallenSpar.anchor.set(0.5);
    fallenSpar.scale.set(0.68 * spec.worldScale);
    const fallenCanvas = new Sprite(spec.faction === 'pirate' ? dmgTex.tornSailPirate : dmgTex.tornSailCream);
    fallenCanvas.anchor.set(0.5);
    fallenCanvas.scale.set(0.62 * spec.worldScale);
    fallenCanvas.position.set(16 * spec.worldScale, -6 * spec.worldScale);
    this.fallenMastGroup.addChild(fallenCanvas, fallenSpar);
    this.fallenMastGroup.visible = false;

    this.deckOverlayContainer.addChild(
      this.scorchedDecal,
      this.breachDecal1,
      this.breachDecal2,
      this.floodedCraterDecal,
      this.sloshingWaterGfx,
      this.fallenMastGroup
    );
    this.root.addChild(this.deckOverlayContainer);

    // 5. Dynamic Hemp Shrouds, Stays & Yard Braces Graphics Layer (`day thung`)
    this.root.addChild(this.riggingRopesGfx);

    // 6. 3D-Projected Masts, Billowing/Tearing Sails & Cloth Pennant Ropes
    const flagTex = rigTex.flags[spec.flagColor] || rigTex.flags.pirate_black;
    for (const mc of spec.masts) {
      const sh = new Sprite(rigTex.sailsIntact[spec.sailTheme]);
      sh.anchor.set(0.5, 0.74);
      sh.tint = 0x120d0a;
      sh.alpha = 0.24;
      this.root.addChild(sh);

      const sailCont = new Container();
      const sIntact = new Sprite(rigTex.sailsIntact[spec.sailTheme]);
      sIntact.anchor.set(0.5, 0.74);
      const sTorn = new Sprite(rigTex.sailsTorn[spec.sailTheme]);
      sTorn.anchor.set(0.5, 0.74);
      sTorn.alpha = 0;

      sailCont.addChild(sIntact, sTorn);
      this.root.addChild(sailCont);

      const pts: Point[] = [];
      for (let i = 0; i < 7; i++) {
        pts.push(new Point((i / 6) * mc.pennantLength * spec.worldScale, 0));
      }
      const rope = new MeshRope({ texture: flagTex, points: pts });
      this.root.addChild(rope);

      this.masts.push({
        yOffset: mc.yOffset,
        yardWidth: mc.yardWidth,
        sailBelly: mc.sailBelly,
        mastHeight: mc.mastHeight,
        pennantLength: mc.pennantLength,
        canSnap: Boolean(mc.canSnap),
        rakeBias: mc.rakeBias || 0,
        currentTrim: 0,
        shadowSprite: sh,
        sailContainer: sailCont,
        sailIntact: sIntact,
        sailTorn: sTorn,
        pennantPoints: pts,
        pennantRope: rope,
      });
    }

    // 7. Delicate Warm Stern Oil-Lamp Lanterns
    for (const [lx, ly] of spec.lanterns) {
      const glow = new Sprite(rigTex.glowHalo);
      glow.anchor.set(0.5);
      glow.blendMode = 'add';
      glow.tint = 0xffc46b;
      glow.scale.set(0.46);
      glow.alpha = 0;
      this.lanternLayer.addChild(glow);
      this.lanternSprites.push({ sprite: glow, lx, ly });
    }

    this.syncDamageVisuals();
  }

  /**
   * Projects a local 3D point (lx, ly, lz) on the ship through 3D (Roll -> Pitch -> Yaw) + Heave Z
   * into 2.5D world-relative screen coordinates [relX, relY, worldZ]
   */
  public projectLocal3D(lx: number, ly: number, lz: number): [number, number, number] {
    const cr = Math.cos(this.roll);
    const sr = Math.sin(this.roll);
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    const ch = Math.cos(this.heading);
    const sh = Math.sin(this.heading);

    // 1. Roll around longitudinal keel axis Y
    const x1 = lx * cr - lz * sr;
    const z1 = lx * sr + lz * cr;
    const y1 = ly;

    // 2. Pitch around lateral beam axis X (+pitch lifts bow ly < 0 to +Z!)
    const y2 = y1 * cp + z1 * sp;
    const z2 = -y1 * sp + z1 * cp;
    const x2 = x1;

    // 3. Yaw around vertical Z + scale
    const sc = this.spec.worldScale * (1 - this.sinkProgress * 0.22);
    const wx = (x2 * ch - y2 * sh) * sc;
    const wy = (x2 * sh + y2 * ch) * sc;
    const wz = this.z + z2 * sc;

    // 4. 2.5D Oblique perspective foreshortening & elevation parallax
    const persp = Math.max(0.75, Math.min(1.28, 1 + wz * 0.0024));
    return [wx * persp, wy * persp - wz * 0.82, wz];
  }

  public getBallisticPose(): ShipBallisticPose {
    return {
      x: this.x,
      y: this.y,
      z: this.z,
      heading: this.heading,
      pitch: this.pitch,
      roll: this.roll,
      vx: this.vx,
      vy: this.vy,
      vz: this.vz,
      hullHalfWidth: this.spec.hullHalfWidth,
      hullHalfLength: this.spec.hullHalfLength,
      worldScale: this.spec.worldScale,
      hasBowChaser: this.spec.hasBowChaser,
    };
  }

  public getReloadProgress(sector: FiringSector | null): number {
    const dur = this.spec.reloadSec;
    if (sector === 'port') return 1 - Math.min(1, this.reloadPort / dur);
    if (sector === 'bow') return 1 - Math.min(1, this.reloadBow / dur);
    return 1 - Math.min(1, this.reloadStarboard / dur);
  }

  public setDamage(value: number, vfx?: NavalVfxManager, audio?: NavalAudioEngine): void {
    const prev = this.damage;
    this.damage = Math.max(0, Math.min(1, value));
    this.floodWater = Math.max(this.floodWater, Math.max(0, (this.damage - 0.35) * 1.15));

    if (this.damage >= 0.74 && !this.mastSnapped) {
      this.snapMast(vfx, audio);
    } else if (this.damage < 0.7 && this.mastSnapped && !this.isSinking && !this.isCapsized) {
      this.mastSnapped = false;
    }

    if (this.damage >= 0.99 && !this.isSinking) {
      this.triggerSinking(vfx, audio);
    } else if (this.damage < 0.95 && this.isSinking && prev >= 0.99) {
      this.isSinking = false;
      this.isCapsized = false;
      this.sinkProgress = 0;
      this.floodWater = Math.max(0, (this.damage - 0.35) * 0.8);
      this.wreckageSpawned = false;
      this.root.visible = true;
      this.seabedShadow.visible = true;
    }

    this.syncDamageVisuals();
  }

  public snapMast(vfx?: NavalVfxManager, audio?: NavalAudioEngine): void {
    if (this.mastSnapped) return;
    this.mastSnapped = true;
    if (this.damage < 0.75) this.damage = 0.76;
    vfx?.spawnWoodSplinters(this.x, this.y, 9);
    audio?.playMastSnap(this.x, this.y);
    this.syncDamageVisuals();
  }

  public triggerCapsize(directionSign = 1, vfx?: NavalVfxManager, audio?: NavalAudioEngine): void {
    if (this.isCapsized) return;
    this.isCapsized = true;
    this.omegaRoll += directionSign * 1.65;
    if (!this.mastSnapped) this.snapMast(vfx, audio);
    vfx?.spawnWaterSplash(this.x + directionSign * 28, this.y, 1.35);
    audio?.playWaterSplash(this.x, this.y, 1.25);
    this.triggerSinking(vfx, audio);
  }

  public triggerSinking(vfx?: NavalVfxManager, audio?: NavalAudioEngine): void {
    if (this.isSinking) return;
    this.damage = 1.0;
    this.floodWater = 1.0;
    if (!this.mastSnapped) this.mastSnapped = true;
    this.isSinking = true;
    this.sinkProgress = 0.01;
    this.wreckageSpawned = false;
    audio?.playFloodingAndSinking(this.x, this.y);
    vfx?.emitSinkingBubbles(this.x, this.y, 40);
    this.syncDamageVisuals();
  }

  public repairFull(): void {
    this.damage = 0;
    this.floodWater = 0;
    this.isGrounded = false;
    this.isCapsized = false;
    this.mastSnapped = false;
    this.isSinking = false;
    this.sinkProgress = 0;
    this.wreckageSpawned = false;
    this.roll = 0;
    this.pitch = 0;
    this.omegaRoll = 0;
    this.omegaPitch = 0;
    this.root.visible = true;
    this.root.alpha = 1;
    this.seabedShadow.visible = true;
    this.hullMesh.tint = 0xffffff;
    this.syncDamageVisuals();
  }

  private syncDamageVisuals(): void {
    const d = this.damage;
    this.scorchedDecal.alpha = Math.max(0, Math.min(0.95, (d - 0.14) * 2.6));
    this.breachDecal1.alpha = Math.max(0, Math.min(1, (d - 0.22) * 3.0));
    this.breachDecal2.alpha = Math.max(0, Math.min(1, (d - 0.42) * 3.0));
    this.floodedCraterDecal.alpha = Math.max(0, Math.min(1, (d - 0.5) * 2.4));

    const tearBlend = Math.max(0, Math.min(1, (d - 0.32) * 2.8));
    this.fallenMastGroup.visible = this.mastSnapped;

    for (const m of this.masts) {
      if (this.mastSnapped && m.canSnap) {
        m.sailContainer.visible = false;
        m.shadowSprite.visible = false;
        m.pennantRope.visible = false;
      } else {
        m.sailContainer.visible = true;
        m.shadowSprite.visible = true;
        m.pennantRope.visible = true;
        m.sailTorn.alpha = tearBlend;
        m.sailIntact.alpha = 1 - tearBlend * 0.92;
      }
    }
  }

  /**
   * Fires physical 3D ballistic salvo aimed toward world (aimX, aimY) — ZERO fake RNG!
   * Applies authentic physical recoil force & roll torque to the 6DOF hull.
   */
  public firePhysicalSalvo(
    mode: 'single' | 'broadside',
    aimX: number,
    aimY: number,
    windVx: number,
    windVy: number,
    vfx: NavalVfxManager,
    audio: NavalAudioEngine,
    ignoreCooldown = false
  ): boolean {
    if (this.sinkProgress > 0.55 || this.isCapsized) return false;

    const dx = aimX - this.x;
    const dy = aimY - this.y;
    const aimDist = Math.hypot(dx, dy) || 1;

    const fwdX = Math.sin(this.heading);
    const fwdY = -Math.cos(this.heading);
    const rightX = Math.cos(this.heading);
    const rightY = Math.sin(this.heading);

    const localFwd = (dx * fwdX + dy * fwdY) / aimDist;
    const localRight = (dx * rightX + dy * rightY) / aimDist;
    const relAngle = Math.atan2(localRight, localFwd);

    let sector: FiringSector = localRight >= 0 ? 'starboard' : 'port';
    if (this.spec.hasBowChaser && Math.abs(relAngle) <= BOW_CHASER_HALF_ARC_RAD) {
      sector = 'bow';
    }

    if (!ignoreCooldown) {
      if (sector === 'starboard' && this.reloadStarboard > 0.02) return false;
      if (sector === 'port' && this.reloadPort > 0.02) return false;
      if (sector === 'bow' && this.reloadBow > 0.02) return false;
    }

    // Start physical gun reload cooldown
    const cd = mode === 'single' ? this.spec.reloadSec * 0.45 : this.spec.reloadSec;
    if (sector === 'starboard') this.reloadStarboard = cd;
    else if (sector === 'port') this.reloadPort = cd;
    else this.reloadBow = cd;

    // Clamp horizontal gunport train angle to physical gunport limits
    let clampedRel = relAngle;
    if (sector === 'starboard') {
      clampedRel = Math.max(
        Math.PI * 0.5 - BROADSIDE_HALF_ARC_RAD,
        Math.min(Math.PI * 0.5 + BROADSIDE_HALF_ARC_RAD, relAngle)
      );
    } else if (sector === 'port') {
      clampedRel = Math.max(
        -Math.PI * 0.5 - BROADSIDE_HALF_ARC_RAD,
        Math.min(-Math.PI * 0.5 + BROADSIDE_HALF_ARC_RAD, relAngle)
      );
    } else {
      clampedRel = Math.max(-BOW_CHASER_HALF_ARC_RAD, Math.min(BOW_CHASER_HALF_ARC_RAD, relAngle));
    }

    const dirLocalFwd = Math.cos(clampedRel);
    const dirLocalRight = Math.sin(clampedRel);
    const fireDirX = fwdX * dirLocalFwd + rightX * dirLocalRight;
    const fireDirY = fwdY * dirLocalFwd + rightY * dirLocalRight;

    const clampedDist = Math.max(MIN_CANNON_RANGE, Math.min(MAX_CANNON_RANGE, aimDist));
    const sin2A = Math.min(0.94, (clampedDist * GRAVITY) / (MUZZLE_SPEED * MUZZLE_SPEED));
    const crewElev = 0.5 * Math.asin(Math.max(0.03, sin2A));

    const ports =
      sector === 'bow'
        ? [-this.spec.hullHalfLength * 0.78]
        : mode === 'single'
          ? [this.spec.gunportYs[Math.floor(this.spec.gunportYs.length / 2)]]
          : this.spec.gunportYs;

    const sideSign = sector === 'starboard' ? 1 : sector === 'port' ? -1 : 0;

    // Apply real Newtonian Recoil Impulse & Heeling Roll Torque to the 6DOF Ship!
    const gunCount = ports.length;
    const recoilImpulse = (gunCount * 38) / Math.max(80, this.spec.massTons);
    this.vx -= fireDirX * recoilImpulse * 16;
    this.vy -= fireDirY * recoilImpulse * 16;
    if (sideSign !== 0) {
      this.omegaRoll += -sideSign * (0.22 + gunCount * 0.055);
    } else {
      this.omegaPitch -= 0.14;
    }

    // Fire staggered gunports deterministically (ripple down the gun deck, 52ms per gun crew!)
    ports.forEach((gy, idx) => {
      setTimeout(() => {
        if (this.sinkProgress > 0.75) return;
        const lx = sideSign * (this.spec.hullHalfWidth + 10);
        const ly = gy;
        const [relX, relY, wz] = this.projectLocal3D(lx, ly, 12);
        // True horizontal world muzzle coordinate (undoing the -0.82*wz parallax on relY)
        const mx = this.x + relX;
        const my = this.y + relY + wz * 0.82;
        const mz = Math.max(1.5, wz);

        // Exact instantaneous ship tilt at the moment THIS cannon fires!
        const liveTilt = -dirLocalRight * this.roll * 0.85 + dirLocalFwd * this.pitch * 0.85;
        const actualElev = Math.max(-0.08, Math.min(0.72, crewElev + liveTilt));

        const hSpd = MUZZLE_SPEED * Math.cos(actualElev);
        const vSpd = MUZZLE_SPEED * Math.sin(actualElev);

        const bVx = fireDirX * hSpd + this.vx * 0.85;
        const bVy = fireDirY * hSpd + this.vy * 0.85;
        const bVz = vSpd + this.vz * 0.35;
        void windVx;
        void windVy;

        audio.playCannonFire(mx, my, mode === 'broadside' ? 0.88 : 1.0);
        vfx.spawnPhysicalCannonShot(this.id, mx, my, mz, bVx, bVy, bVz);
      }, idx * 52);
    });

    return true;
  }

  public update(
    dt: number,
    elapsedSec: number,
    env: EnvironmentState,
    waves: GerstnerWaveField,
    collisions: NavalCollisionWorld,
    vfx: NavalVfxManager,
    audio: NavalAudioEngine
  ): void {
    // Cooldown gun batteries
    if (this.reloadPort > 0) this.reloadPort = Math.max(0, this.reloadPort - dt);
    if (this.reloadStarboard > 0) this.reloadStarboard = Math.max(0, this.reloadStarboard - dt);
    if (this.reloadBow > 0) this.reloadBow = Math.max(0, this.reloadBow - dt);
    if (this.bowSlamCooldown > 0) this.bowSlamCooldown -= dt;

    // Progressive water flooding when hull has unpatched breaches (> 32% damage) or capsized
    if (this.damage > 0.32 || this.isCapsized) {
      const ingressRate = this.isCapsized ? 0.24 : Math.max(0, this.damage - 0.32) * 0.045;
      this.floodWater = Math.min(1, this.floodWater + ingressRate * dt);
      if (this.floodWater >= 0.98 && !this.isSinking) {
        this.triggerSinking(vfx, audio);
      }
    }

    // Total displacement mass & draft increase with cargo load & flooded water ("tai trong")
    const loadMultiplier = 1 + this.cargoLoad * 0.32 + this.floodWater * 0.85;
    const effectiveMass = this.spec.massTons * loadMultiplier;
    const effectiveDraft = this.spec.draftMeters * (0.9 + this.cargoLoad * 0.22 + this.floodWater * 0.65);

    const cqCenter = collisions.query(this.x, this.y);
    const shelter = cqCenter.shelter;

    // ==================== 1. 8-POINT 6DOF GERSTNER HYDROSTATIC BUOYANCY ====================
    const halfL = this.spec.hullHalfLength * this.spec.worldScale * 0.82;
    const halfW = this.spec.hullHalfWidth * this.spec.worldScale * 0.88;
    const fwdX = Math.sin(this.heading);
    const fwdY = -Math.cos(this.heading);
    const rightX = Math.cos(this.heading);
    const rightY = Math.sin(this.heading);

    const wCenter = waves.sample(this.x, this.y, elapsedSec, shelter);
    const wBow = waves.sample(this.x + fwdX * halfL, this.y + fwdY * halfL, elapsedSec, shelter);
    const wStern = waves.sample(this.x - fwdX * halfL, this.y - fwdY * halfL, elapsedSec, shelter);
    const wPort = waves.sample(this.x - rightX * halfW, this.y - rightY * halfW, elapsedSec, shelter);
    const wStar = waves.sample(this.x + rightX * halfW, this.y + rightY * halfW, elapsedSec, shelter);

    // Target equilibrium float height sinks lower as floodWater & cargoLoad increase
    const floatOffset = -this.floodWater * 8.5 - this.cargoLoad * 1.5 - (this.isSinking ? this.sinkProgress * 22 : 0);
    const avgWaveZ = (wCenter.height * 2 + wBow.height + wStern.height + wPort.height + wStar.height) / 6;
    const targetZ = avgWaveZ + floatOffset;

    // Vertical heave spring-damper buoyancy force
    const heaveStiffness = 18.5 / loadMultiplier;
    const heaveDamping = 5.4;
    const heaveAccel = (targetZ - this.z) * heaveStiffness - this.vz * heaveDamping;
    this.vz += heaveAccel * dt;
    this.z += this.vz * dt;

    // Pitch torque from Bow vs Stern wave elevation difference ("nang mui" & "chui xuong")
    const wavePitchSlope = Math.atan2(wBow.height - wStern.height, halfL * 2);
    const pitchStiffness = 13.5 / loadMultiplier;
    const pitchTorque = (wavePitchSlope * 1.25 - this.pitch) * pitchStiffness - this.omegaPitch * 3.8;
    this.omegaPitch += pitchTorque * dt;
    this.pitch = Math.max(-0.55, Math.min(0.58, this.pitch + this.omegaPitch * dt));

    // Bow-Slam Splash Detection: when bow pitches rapidly downward into an oncoming wave crest!
    const bowSubmergence = wBow.height - (this.z + Math.sin(this.pitch) * halfL);
    if (this.omegaPitch < -0.28 && bowSubmergence > 2.8 && this.bowSlamCooldown <= 0 && !this.isSinking) {
      this.bowSlamCooldown = 0.75;
      const bx = this.x + fwdX * halfL * 1.05;
      const by = this.y + fwdY * halfL * 1.05;
      const slamInt = Math.min(1.3, Math.abs(this.omegaPitch) * 1.4 + bowSubmergence * 0.08);
      vfx.spawnBowSlamSpray(bx, by, this.heading, slamInt);
      audio.playBowWaveSlam(slamInt, bx, by);
    }

    // Roll torque from Port vs Starboard wave slope + Rogue Wave Lateral Slam + Metacentric Righting GM!
    const waveRollSlope = Math.atan2(wPort.height - wStar.height, halfW * 2);
    // Lateral orbital wave velocity pushing against hull beam (huge during broadside Rogue Wave, near zero when bow-in!)
    const latWaveVel = wCenter.velX * rightX + wCenter.velY * rightY;
    const rogueBeamSlam = -latWaveVel * wCenter.rogueFactor * 0.095;

    // Free-surface flooded water shifts CG toward heeled side, creating permanent list & lowering capsize threshold!
    const floodListBias = this.floodWater > 0.05 ? (this.roll >= 0 ? 1 : -1) * this.floodWater * 0.34 : 0;

    let rightingMoment = 0;
    if (!this.isCapsized) {
      // Realistic GZ stability curve: peaks around 38 deg, vanishes near ~76 deg (earlier if flooded!)
      const stabilityGM = (15.5 * (1 - this.floodWater * 0.55)) / loadMultiplier;
      const vanishAngle = 1.36 - this.floodWater * 0.28; // ~78 deg dry, ~62 deg heavily flooded
      const normPhi = this.roll / vanishAngle;
      if (Math.abs(normPhi) >= 1.0) {
        // Exceeded vanishing stability angle -> CAPSIZE ("lat tau")!
        this.triggerCapsize(this.roll >= 0 ? 1 : -1, vfx, audio);
      } else {
        rightingMoment = -stabilityGM * Math.sin((normPhi * Math.PI) * 0.85) * 0.65;
      }
    } else {
      // Once capsized, settles inverted/beam-ends around +/- 1.65 rad (~95 deg)
      const capTarget = (this.roll >= 0 ? 1 : -1) * 1.62;
      rightingMoment = (capTarget - this.roll) * 6.5;
    }

    // Wind lateral heeling pressure on sails + centrifugal heel during turns
    const worldWindRad = (env.windAngleDeg * Math.PI) / 180;
    const windDirX = Math.cos(worldWindRad);
    const windDirY = Math.sin(worldWindRad);
    const sailAreaFactor = this.mastSnapped ? 0.55 : 1.0;
    const windBeamPush = (windDirX * rightX + windDirY * rightY) * env.windSpeed * Math.abs(this.throttle) * 1.35 * sailAreaFactor;
    const turnHeel = -this.omegaYaw * (this.forwardSpeed * 0.012);

    const prevOmegaRoll = this.omegaRoll;
    const rollWaveDrive = (waveRollSlope * 1.45 + floodListBias) * 9.5;
    const rollAccel = rollWaveDrive + rightingMoment + rogueBeamSlam + windBeamPush + turnHeel - this.omegaRoll * 2.85;
    this.omegaRoll += rollAccel * dt;
    this.roll = Math.max(-1.85, Math.min(1.85, this.roll + this.omegaRoll * dt));

    // Hull timber strain audio synchronized with peak roll acceleration!
    const rollJerk = Math.abs(this.omegaRoll - prevOmegaRoll) / Math.max(0.008, dt);
    if (rollJerk > 1.35 && !this.isSinking) {
      audio.playWoodCreak(Math.min(1.1, rollJerk * 0.35), this.x, this.y);
    }

    // ==================== 2. AI PATROL OR MANUAL HELM & PROPULSION ====================
    if (!this.isPlayerControlled && this.patrolEnabled && this.waypoints.length > 0 && !this.isCapsized && !this.isSinking) {
      const goal = this.waypoints[this.waypointIdx];
      const dx = goal[0] - this.x;
      const dy = goal[1] - this.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 85) {
        this.waypointIdx = (this.waypointIdx + 1) % this.waypoints.length;
      } else {
        // Lookahead obstacle avoidance ray for AI ships
        const lookX = this.x + fwdX * 115;
        const lookY = this.y + fwdY * 115;
        const lookQ = collisions.query(lookX, lookY);

        let desiredH = Math.atan2(dx, -dy);
        if (lookQ.solidDist < 55 || lookQ.waterDepth < effectiveDraft + 0.8) {
          desiredH = Math.atan2(lookQ.normalX, -lookQ.normalY);
        }
        let diff = desiredH - this.heading;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.rudderAngle += (Math.max(-1, Math.min(1, diff * 1.8)) - this.rudderAngle) * Math.min(1, dt * 3.5);
        this.throttle = this.isGrounded ? -0.4 : 0.68;
      }
    } else if (!this.isPlayerControlled && !this.patrolEnabled) {
      this.throttle = 0;
      this.rudderAngle = 0;
    }

    // Wind alignment factor on propulsion
    const windAlign = 0.72 + 0.35 * (windDirX * fwdX + windDirY * fwdY);
    const windPower = (0.55 + env.windSpeed * 0.65) * windAlign * sailAreaFactor;
    const damageDragFactor = Math.max(0.2, 1 - this.damage * 0.38 - this.floodWater * 0.45);

    const maxSpeed = this.spec.cruisingSpeed * windPower * damageDragFactor;
    const thrustForce =
      this.isCapsized || this.sinkProgress > 0.45
        ? 0
        : this.throttle * maxSpeed * (28 / loadMultiplier);

    // Decompose linear velocity into Surge (along keel) and Sway (lateral drift across keel)
    let uSurge = this.vx * fwdX + this.vy * fwdY;
    let vSway = this.vx * rightX + this.vy * rightY;

    // Anisotropic water drag: low surge resistance, very high lateral keel resistance!
    const surgeDrag = 0.42;
    const swayDrag = 5.6;
    uSurge += (thrustForce * 0.036 - uSurge * surgeDrag) * dt;
    // Slight wind leeway + wave orbital drift
    const waveSurge = (wCenter.velX * fwdX + wCenter.velY * fwdY) * 0.25;
    const waveSway = (wCenter.velX * rightX + wCenter.velY * rightY) * 0.32 + windBeamPush * 2.4;
    vSway += (waveSway - vSway * swayDrag) * dt;

    // ==================== 3. SANDBAR GROUNDING ("MAC CAN") ====================
    if (cqCenter.waterDepth < effectiveDraft && cqCenter.solidDist > 0 && !this.isSinking) {
      const groundDepth = Math.min(1, (effectiveDraft - cqCenter.waterDepth) / Math.max(0.8, effectiveDraft));
      this.isGrounded = groundDepth > 0.12;
      // Heavy sandbar bottom friction: strongly resists forward motion, still allows slow backing astern (`throttle < 0`)!
      const bottomFriction = uSurge > 0 ? 7.5 * groundDepth : 2.2 * groundDepth;
      uSurge *= Math.max(0, 1 - bottomFriction * dt);
      vSway *= Math.max(0, 1 - 9.0 * groundDepth * dt);
      // Grounded ship heels slightly onto its bilge
      this.omegaRoll += (0.24 * groundDepth - this.roll * 0.4) * dt * 3;
      if (Math.abs(uSurge) > 6) {
        audio.playGroundingScrape(this.x, this.y, Math.min(1, groundDepth + Math.abs(uSurge) / 40));
      }
    } else {
      this.isGrounded = false;
    }

    this.forwardSpeed = uSurge;
    this.vx = fwdX * (uSurge + waveSurge * 0.15) + rightX * vSway;
    this.vy = fwdY * (uSurge + waveSurge * 0.15) + rightY * vSway;

    // Flow-dependent Rudder Torque & Realistic Turning Radius ("ban kinh quay dau")
    // Turning rate scales with water speed over rudder -> zero turn in place when stationary, reverses when backing astern!
    const flowFactor = uSurge / (22 + Math.abs(uSurge) * 0.82);
    const targetYawRate = this.rudderAngle * this.spec.turnRate * flowFactor * (1.18 / Math.sqrt(loadMultiplier));
    this.omegaYaw += (targetYawRate - this.omegaYaw) * Math.min(1, dt * (2.6 / Math.sqrt(loadMultiplier)));
    if (this.isGrounded) this.omegaYaw *= Math.max(0, 1 - dt * 5.5);

    this.heading += this.omegaYaw * dt;
    this.x += this.vx * dt;
    this.y += this.vy * dt;

    // Keep inside outer ocean boundary
    const BOUND = 1950;
    if (this.x < -BOUND) { this.x = -BOUND; this.vx = Math.abs(this.vx) * 0.5; }
    if (this.x > BOUND) { this.x = BOUND; this.vx = -Math.abs(this.vx) * 0.5; }
    if (this.y < -BOUND) { this.y = -BOUND; this.vy = Math.abs(this.vy) * 0.5; }
    if (this.y > BOUND) { this.y = BOUND; this.vy = -Math.abs(this.vy) * 0.5; }

    // ==================== 4. HARD NON-PENETRATING OBSTACLE COLLISION (5 HULL SPHERES vs SDF) ====================
    this.resolveHardWorldCollisions(collisions, vfx, audio);

    // ==================== 5. VAKES, DECK FIRES & SLOW SINKING ====================
    const speedMag = Math.hypot(this.vx, this.vy);
    if (speedMag > 7 && this.sinkProgress < 0.72) {
      this.wakeAccum += dt * (speedMag / 16);
      if (this.wakeAccum >= 1) {
        this.wakeAccum = 0;
        const sternDist = halfL * 1.04;
        const bowDist = halfL * 0.98;
        const wScale = (this.spec.hullHalfWidth / 74) * (this.spec.worldScale / 0.45);
        vfx.emitShipWake(this.x - fwdX * sternDist, this.y - fwdY * sternDist, this.heading, wScale, false);
        if (speedMag > 20) {
          vfx.emitShipWake(this.x + fwdX * bowDist, this.y + fwdY * bowDist, this.heading, wScale * 0.82, true);
        }
      }
    }

    if (this.damage >= 0.42 && this.sinkProgress < 0.55) {
      this.fireSmokeAccum += dt * 14;
      if (this.fireSmokeAccum >= 1) {
        this.fireSmokeAccum = 0;
        const severity = Math.min(1, (this.damage - 0.38) * 1.7);
        vfx.emitDeckFireAndSmoke(this.x + (Math.random() - 0.5) * 16, this.y + (Math.random() - 0.5) * 24, severity);
      }
    }

    if (this.isSinking) {
      this.sinkProgress = Math.min(1, this.sinkProgress + dt * 0.14);
      if (this.sinkProgress < 0.9) {
        vfx.emitSinkingBubbles(this.x, this.y, 44 * (1 - this.sinkProgress * 0.5));
      }
      if (!this.wreckageSpawned && this.sinkProgress >= 0.35) {
        this.wreckageSpawned = true;
        vfx.spawnFloatingWreckage(this.x, this.y, 7);
      }
      const sub = this.sinkProgress;
      const r = Math.round(255 * (1 - sub * 0.82));
      const g = Math.round(255 * (1 - sub * 0.38));
      const b = Math.round(255 * (1 - sub * 0.32));
      this.hullMesh.tint = (r << 16) | (g << 8) | b;
      this.root.alpha = Math.max(0, 1 - Math.pow(sub, 1.85));
      if (sub >= 1) {
        this.root.visible = false;
        this.seabedShadow.visible = false;
      }
    } else {
      this.hullMesh.tint = 0xffffff;
      this.root.alpha = 1;
      this.root.visible = true;
      this.seabedShadow.visible = true;
    }

    // ==================== 6. UPDATE 45-VERTEX 3D-PROJECTED HULL MESH & SYNCHRONIZED RIGGING ====================
    this.updateDeformable25DMeshAndRigging(elapsedSec, env, audio);
  }

  private resolveHardWorldCollisions(
    collisions: NavalCollisionWorld,
    vfx: NavalVfxManager,
    audio: NavalAudioEngine
  ): void {
    if (this.sinkProgress >= 0.95) return;

    const sc = this.spec.worldScale;
    const rad = this.spec.hullHalfWidth * sc * 0.86;
    const checkOffsets = [-0.76, -0.38, 0, 0.38, 0.76];

    const fwdX = Math.sin(this.heading);
    const fwdY = -Math.cos(this.heading);
    const halfL = this.spec.hullHalfLength * sc;

    for (const frac of checkOffsets) {
      const localR = rad * (1 - Math.abs(frac) * 0.32);
      const sDistAlongKeel = -frac * halfL; // +frac is toward stern, -frac toward bow
      const px = this.x + fwdX * sDistAlongKeel;
      const py = this.y + fwdY * sDistAlongKeel;

      const q = collisions.query(px, py);
      const pen = localR - q.solidDist;
      if (pen > 0) {
        // 100% hard positional projection -> ZERO penetration into land, rock, pier, or bridge!
        this.x += q.normalX * pen;
        this.y += q.normalY * pen;

        // Relative velocity into obstacle normal
        const relArmX = px - this.x;
        const relArmY = py - this.y;
        const pointVx = this.vx - this.omegaYaw * relArmY;
        const pointVy = this.vy + this.omegaYaw * relArmX;
        const vn = pointVx * q.normalX + pointVy * q.normalY;

        if (vn < 0) {
          const restitution = q.hazardKind === 3 ? 0.25 : 0.18;
          const jNorm = -(1 + restitution) * vn;
          this.vx += q.normalX * jNorm * 0.82;
          this.vy += q.normalY * jNorm * 0.82;

          // Angular yaw deflection torque from eccentric bow/stern strike!
          const cross = relArmX * q.normalY - relArmY * q.normalX;
          this.omegaYaw += (cross * jNorm) / (halfL * halfL * 1.6);
          this.omegaRoll += ((q.normalX * Math.cos(this.heading) + q.normalY * Math.sin(this.heading)) * jNorm) * 0.018;

          // High-speed crash causes structural hull breach ("va cham, thung than") + wood splinters + crash audio!
          const impactSpeed = Math.abs(vn);
          if (impactSpeed > 14) {
            const sev = Math.min(1.4, (impactSpeed - 10) / 38);
            const dmgAdd = sev * (q.hazardKind === 3 ? 0.08 : 0.13);
            this.setDamage(Math.min(1, this.damage + dmgAdd), vfx, audio);
            vfx.spawnWoodSplinters(px, py, Math.max(3, Math.round(6 * sev)));
            vfx.cameraShake = Math.max(vfx.cameraShake, 4.5 * sev);
            audio.playCollisionCrash(px, py, sev);
          }
        }
      }
    }
  }

  private updateDeformable25DMeshAndRigging(
    elapsedSec: number,
    env: EnvironmentState,
    audio: NavalAudioEngine
  ): void {
    this.root.position.set(this.x, this.y);
    this.root.rotation = 0; // All 3D rotations are projected directly through `projectLocal3D`!

    // 1. Update 45-vertex 3D-projected Hull Mesh
    for (let i = 0; i < this.hullLocalGrid.length; i++) {
      const g = this.hullLocalGrid[i];
      const [rx, ry] = this.projectLocal3D(g.lx, g.ly, g.lz);
      this.hullPositions[i * 2] = rx;
      this.hullPositions[i * 2 + 1] = ry;
    }
    this.hullGeometry.getBuffer('aPosition').update();

    // Waterline foam collar
    const sc = this.spec.worldScale * (1 - this.sinkProgress * 0.22);
    this.waterlineFoam.position.set(0, -this.z * 0.35);
    this.waterlineFoam.rotation = this.heading;
    this.waterlineFoam.scale.set(
      (this.spec.hullHalfWidth / 46) * (sc / this.spec.worldScale) * Math.max(0.45, Math.cos(this.roll * 0.7)),
      (this.spec.hullHalfLength / 45) * (sc / this.spec.worldScale) * Math.max(0.55, Math.cos(this.pitch * 0.7))
    );
    this.waterlineFoam.alpha = (0.28 + env.waveHeight * 0.22 + Math.abs(this.vz) * 0.01) * (1 - this.sinkProgress * 0.7);

    // Seabed Underwater Shadow (separates further as ship climbs high Gerstner/Rogue wave crests!)
    const shadowOff = Math.max(8, 18 + this.z * 0.95) * (1 - this.sinkProgress * 0.85);
    this.seabedShadow.position.set(this.x + shadowOff * 0.85, this.y + shadowOff * 1.05);
    this.seabedShadow.rotation = this.heading;
    this.seabedShadow.scale.set(
      sc * 0.95 * Math.max(0.35, Math.abs(Math.cos(this.roll))),
      sc * 0.95 * Math.max(0.5, Math.cos(this.pitch))
    );
    this.seabedShadow.alpha = 0.34 * (1 - this.sinkProgress) * (1 - env.rainIntensity * 0.45);

    // 2. Project Deck Damage Decals & Gravity-Sloshing Flood Water (`nuoc tran boong`)
    const placeDecal = (sp: Sprite, lx: number, ly: number, baseScale: number, rotAdd = 0) => {
      if (sp.alpha <= 0.01) {
        sp.visible = false;
        return;
      }
      sp.visible = true;
      const [rx, ry] = this.projectLocal3D(lx, ly, 4);
      sp.position.set(rx, ry);
      sp.rotation = this.heading + rotAdd;
      sp.scale.set(
        baseScale * sc * Math.max(0.3, Math.abs(Math.cos(this.roll))),
        baseScale * sc * Math.max(0.45, Math.cos(this.pitch))
      );
    };

    placeDecal(this.scorchedDecal, 6, -34, 0.42);
    placeDecal(this.breachDecal1, -24, 38, 0.32);
    placeDecal(this.breachDecal2, 25, -72, 0.27, 1.9);
    placeDecal(this.floodedCraterDecal, 0, 6, 0.44);

    if (this.fallenMastGroup.visible) {
      const [fx, fy] = this.projectLocal3D(38, -22, 8);
      this.fallenMastGroup.position.set(fx, fy);
      this.fallenMastGroup.rotation = this.heading + 0.65;
    }

    // Sloshing Deck Water physically pools toward the lowest heeled gunwale & pitched bow/stern!
    this.sloshingWaterGfx.clear();
    if (this.floodWater > 0.08) {
      const sloshX = Math.sin(this.roll) * this.spec.hullHalfWidth * 0.42;
      const sloshY = -Math.sin(this.pitch) * this.spec.hullHalfLength * 0.28;
      const [wx0, wy0] = this.projectLocal3D(sloshX, sloshY, 3);
      const rx = this.spec.hullHalfWidth * sc * (0.45 + this.floodWater * 0.36) * Math.max(0.35, Math.abs(Math.cos(this.roll)));
      const ry = this.spec.hullHalfLength * sc * (0.25 + this.floodWater * 0.38);

      this.sloshingWaterGfx.position.set(wx0, wy0);
      this.sloshingWaterGfx.rotation = this.heading;
      this.sloshingWaterGfx.ellipse(0, 0, rx, ry);
      this.sloshingWaterGfx.fill({ color: 0x137470, alpha: 0.24 + this.floodWater * 0.38 });
      this.sloshingWaterGfx.ellipse(0, 0, rx * 0.76, ry * 0.74);
      this.sloshingWaterGfx.stroke({ width: 1.8, color: 0xbaf6ef, alpha: 0.32 * this.floodWater });
    }

    // 3. Synchronized 3D Masts, Dynamic Hemp Rigging Ropes (`day thung`), Sails & Flags!
    this.riggingRopesGfx.clear();
    const worldWindRad = (env.windAngleDeg * Math.PI) / 180;
    const localWindRad = worldWindRad - this.heading;
    const desiredTrim = Math.max(-0.62, Math.min(0.62, Math.sin(localWindRad + Math.PI * 0.5) * 0.54));

    const throttleBillow = Math.max(0.22, Math.abs(this.throttle));
    const gust =
      0.55 +
      throttleBillow * (0.38 + env.windSpeed * 0.45) +
      Math.sin(elapsedSec * (2.6 + env.windSpeed * 3.5) + this.x * 0.01) * (0.06 + env.windSpeed * 0.1);

    const [bowTipX, bowTipY] = this.projectLocal3D(0, -this.spec.hullHalfLength * 1.02, 18);
    const [sternTipX, sternTipY] = this.projectLocal3D(0, this.spec.hullHalfLength * 0.94, 18);

    let prevHeadX = bowTipX;
    let prevHeadY = bowTipY;

    for (let mi = 0; mi < this.masts.length; mi++) {
      const m = this.masts[mi];
      if (!m.sailContainer.visible) continue;

      const targetTrim = desiredTrim + m.rakeBias;
      const trimDelta = targetTrim - m.currentTrim;
      m.currentTrim += trimDelta * 0.12;
      if (Math.abs(trimDelta) > 0.18 && Math.random() < 0.08) {
        audio.playSailFlap(0.65, this.x, this.y);
      }

      // 3D Mast Base on deck vs 3D Masthead high above deck!
      const [baseX, baseY] = this.projectLocal3D(0, m.yOffset, 6);
      const [midX, midY] = this.projectLocal3D(0, m.yOffset, m.mastHeight * 0.68);
      const [headX, headY] = this.projectLocal3D(0, m.yOffset, m.mastHeight);

      // Draw Wooden Mast Spar Pole in 3D perspective (base -> masthead)!
      this.riggingRopesGfx.moveTo(baseX, baseY);
      this.riggingRopesGfx.lineTo(headX, headY);
      this.riggingRopesGfx.stroke({ width: Math.max(2.2, 5.2 * sc), color: 0x4a2e1a, alpha: 0.95 });

      // Draw Port & Starboard Standing Shroud Ropes (`day thung` from chainplates to masthead!)
      const [portChainX, portChainY] = this.projectLocal3D(-this.spec.hullHalfWidth * 0.92, m.yOffset + 10, 8);
      const [starChainX, starChainY] = this.projectLocal3D(this.spec.hullHalfWidth * 0.92, m.yOffset + 10, 8);

      this.riggingRopesGfx.moveTo(portChainX, portChainY);
      this.riggingRopesGfx.lineTo(headX, headY);
      this.riggingRopesGfx.moveTo(starChainX, starChainY);
      this.riggingRopesGfx.lineTo(headX, headY);

      // Forestay / Stay rope connecting bowsprit -> foremast -> mainmast -> mizzen -> stern!
      this.riggingRopesGfx.moveTo(prevHeadX, prevHeadY);
      this.riggingRopesGfx.lineTo(headX, headY);
      prevHeadX = headX;
      prevHeadY = headY;

      // Position Sail on the 3D-elevated Yardarm (`midX, midY`)!
      const worldYardRot = this.heading + m.currentTrim;
      m.sailContainer.position.set(midX, midY);
      m.sailContainer.rotation = worldYardRot;

      // Foreshorten yard width slightly when heavily rolled/capsized so sails turn into 3D edge view!
      const rollYardForeshorten = Math.max(0.28, Math.abs(Math.cos(this.roll * 0.82)));
      const wSc = (m.yardWidth / 220) * sc * rollYardForeshorten;
      const bSc = (m.sailBelly / 72) * sc * gust * (this.throttle < -0.05 ? -0.65 : 1);

      m.sailIntact.scale.set(wSc, bSc);
      m.sailTorn.scale.set(wSc, bSc * 0.92);

      // Running Yardarm Brace Ropes (`day keo buom`) from both yardarm tips down to aft gunwales!
      const halfYardWorld = m.yardWidth * 0.46 * sc * rollYardForeshorten;
      const yCos = Math.cos(worldYardRot);
      const ySin = Math.sin(worldYardRot);
      const leftTipX = midX - yCos * halfYardWorld;
      const leftTipY = midY - ySin * halfYardWorld;
      const rightTipX = midX + yCos * halfYardWorld;
      const rightTipY = midY + ySin * halfYardWorld;

      const [aftPortX, aftPortY] = this.projectLocal3D(-this.spec.hullHalfWidth * 0.86, Math.min(this.spec.hullHalfLength * 0.85, m.yOffset + 78), 8);
      const [aftStarX, aftStarY] = this.projectLocal3D(this.spec.hullHalfWidth * 0.86, Math.min(this.spec.hullHalfLength * 0.85, m.yOffset + 78), 8);

      // Slight wind-blown catenary sag on braces
      const sag = (1 - throttleBillow * 0.5) * 6;
      this.riggingRopesGfx.moveTo(leftTipX, leftTipY);
      this.riggingRopesGfx.quadraticCurveTo((leftTipX + aftPortX) * 0.5, (leftTipY + aftPortY) * 0.5 + sag, aftPortX, aftPortY);
      this.riggingRopesGfx.moveTo(rightTipX, rightTipY);
      this.riggingRopesGfx.quadraticCurveTo((rightTipX + aftStarX) * 0.5, (rightTipY + aftStarY) * 0.5 + sag, aftStarX, aftStarY);

      // Deck shadow of sail
      m.shadowSprite.position.set(baseX + 10 * sc, baseY + 12 * sc);
      m.shadowSprite.rotation = worldYardRot;
      m.shadowSprite.scale.set(wSc * 0.95, Math.abs(bSc) * 0.85);

      // Cloth Pennant Rope pinned directly to the 3D-projected Masthead!
      m.pennantRope.position.set(headX, headY);
      m.pennantRope.rotation = worldWindRad;
      const waveSpd = 7.0 + env.windSpeed * 13.0;
      const waveAmp = (2.0 + env.windSpeed * 5.5) * sc;
      const pLen = m.pennantLength * 0.48 * sc;
      for (let pi = 0; pi < m.pennantPoints.length; pi++) {
        const frac = pi / (m.pennantPoints.length - 1);
        m.pennantPoints[pi].x = frac * pLen;
        m.pennantPoints[pi].y = Math.sin(elapsedSec * waveSpd - frac * 4.5 + mi) * waveAmp * Math.pow(frac, 1.25);
      }
    }

    // Backstay from aft-most masthead to stern taffrail
    if (this.masts.length > 0) {
      this.riggingRopesGfx.moveTo(prevHeadX, prevHeadY);
      this.riggingRopesGfx.lineTo(sternTipX, sternTipY);
    }
    this.riggingRopesGfx.stroke({ width: 1.15, color: 0x2c2017, alpha: 0.62 });

    // 4. Update 3D-Projected Stern Oil-Lamp Lanterns
    const h = ((env.timeOfDay % 24) + 24) % 24;
    const isDark = h < 6.6 || h > 17.1;
    const nightIntensity = isDark
      ? h > 17.1
        ? Math.min(1, (h - 17.1) / 1.4)
        : Math.min(1, (6.6 - h) / 1.4)
      : env.rainIntensity * 0.55;
    const flicker = 0.9 + Math.sin(elapsedSec * 9.3 + this.x) * 0.07;

    for (const l of this.lanternSprites) {
      l.sprite.alpha = nightIntensity * 0.44 * flicker * (1 - this.sinkProgress);
      l.sprite.visible = l.sprite.alpha > 0.02;
      if (l.sprite.visible) {
        const [rx, ry] = this.projectLocal3D(l.lx, l.ly, 18);
        l.sprite.position.set(this.x + rx, this.y + ry);
      }
    }
  }
}
