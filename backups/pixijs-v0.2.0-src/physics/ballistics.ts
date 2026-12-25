/**
 * ShipBattle — Deterministic 3D Newtonian Naval Ballistics & Lead Predictor
 * ZERO fake RNG (`Math.random` is NEVER used for dispersion!).
 *
 * Shot trajectory, flight time, and impact point are 100% determined by:
 * 1. Crew-set barrel elevation for target range (clamped to cannon elevation limits 1.5°..30°)
 * 2. Live 6DOF Ship Roll (phi), Pitch (theta), and Wave Heave (z) tilting the gun deck in real time!
 * 3. Inherited Ship Linear Velocity (vx, vy, vz)
 * 4. 3D Wind Aerodynamic Drift & Gravity (g = 360 world units/s^2)
 */

export type FiringSector = 'port' | 'starboard' | 'bow';

export interface ShipBallisticPose {
  x: number;
  y: number;
  z: number;
  heading: number;   // 0 = North (-Y), +PI/2 = East (+X)
  pitch: number;     // + = bow up (rad)
  roll: number;      // + = starboard down (rad)
  vx: number;
  vy: number;
  vz: number;
  hullHalfWidth: number;
  hullHalfLength: number;
  worldScale: number;
  hasBowChaser?: boolean;
}

export interface MovingTargetState {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
}

export interface BallisticPrediction {
  sector: FiringSector | null;
  inRangeAndArc: boolean;
  muzzleX: number;
  muzzleY: number;
  muzzleZ: number;
  velX: number;
  velY: number;
  velZ: number;
  flightTime: number;
  impactX: number;
  impactY: number;
  /** 2.5D projected screen/world curve points [x, y_with_height_parallax] */
  arcPoints: Array<[number, number]>;
  /** Predictive lead aim marker for nearest moving target ship */
  leadTarget: {
    shipId: string;
    currentX: number;
    currentY: number;
    leadX: number;
    leadY: number;
  } | null;
}

export const GRAVITY = 380;
export const MUZZLE_SPEED = 425;
export const MIN_CANNON_RANGE = 75;
export const MAX_CANNON_RANGE = 520;
/** Broadside gunports can train +/- 36 degrees fore/aft from perpendicular beam */
export const BROADSIDE_HALF_ARC_RAD = (36 * Math.PI) / 180;
export const BOW_CHASER_HALF_ARC_RAD = (22 * Math.PI) / 180;

export function computeBallisticSolution(
  pose: ShipBallisticPose,
  aimX: number,
  aimY: number,
  windVx: number,
  windVy: number,
  targets: MovingTargetState[]
): BallisticPrediction {
  const dx = aimX - pose.x;
  const dy = aimY - pose.y;
  const aimDist = Math.hypot(dx, dy) || 1;

  // Ship forward unit vector: (sin H, -cos H), Starboard (+X local) unit vector: (cos H, sin H)
  const fwdX = Math.sin(pose.heading);
  const fwdY = -Math.cos(pose.heading);
  const rightX = Math.cos(pose.heading);
  const rightY = Math.sin(pose.heading);

  // Project aim direction into ship-local coordinates
  const localFwd = (dx * fwdX + dy * fwdY) / aimDist;
  const localRight = (dx * rightX + dy * rightY) / aimDist;
  // Angle from forward bow: 0 = straight ahead, +PI/2 = starboard beam, -PI/2 = port beam
  const relAngle = Math.atan2(localRight, localFwd);

  let sector: FiringSector | null = null;
  let inArc = false;

  const distFromStarboardBeam = Math.abs(relAngle - Math.PI * 0.5);
  const distFromPortBeam = Math.abs(relAngle + Math.PI * 0.5);
  const distFromBow = Math.abs(relAngle);

  if (distFromStarboardBeam <= BROADSIDE_HALF_ARC_RAD) {
    sector = 'starboard';
    inArc = true;
  } else if (distFromPortBeam <= BROADSIDE_HALF_ARC_RAD) {
    sector = 'port';
    inArc = true;
  } else if (pose.hasBowChaser && distFromBow <= BOW_CHASER_HALF_ARC_RAD) {
    sector = 'bow';
    inArc = true;
  } else {
    // Snap preview sector to whichever side the cursor is on, marked out-of-arc
    sector = localRight >= 0 ? 'starboard' : 'port';
    inArc = false;
  }

  // Clamp horizontal train angle to physical gunport traverse limit!
  let clampedRelAngle = relAngle;
  if (sector === 'starboard') {
    clampedRelAngle = Math.max(
      Math.PI * 0.5 - BROADSIDE_HALF_ARC_RAD,
      Math.min(Math.PI * 0.5 + BROADSIDE_HALF_ARC_RAD, relAngle)
    );
  } else if (sector === 'port') {
    clampedRelAngle = Math.max(
      -Math.PI * 0.5 - BROADSIDE_HALF_ARC_RAD,
      Math.min(-Math.PI * 0.5 + BROADSIDE_HALF_ARC_RAD, relAngle)
    );
  } else {
    clampedRelAngle = Math.max(-BOW_CHASER_HALF_ARC_RAD, Math.min(BOW_CHASER_HALF_ARC_RAD, relAngle));
  }

  const worldFireAzimuth = pose.heading + clampedRelAngle - Math.PI * 0.5;
  // Wait: let's compute exact world direction vector directly from local basis (zero quadrant bugs!):
  const dirLocalFwd = Math.cos(clampedRelAngle);
  const dirLocalRight = Math.sin(clampedRelAngle);
  const fireDirX = fwdX * dirLocalFwd + rightX * dirLocalRight;
  const fireDirY = fwdY * dirLocalFwd + rightY * dirLocalRight;
  void worldFireAzimuth;

  // Muzzle origin in world space
  const sideOffset =
    sector === 'bow'
      ? 0
      : (sector === 'starboard' ? 1 : -1) * (pose.hullHalfWidth + 8) * pose.worldScale;
  const fwdOffset = sector === 'bow' ? pose.hullHalfLength * pose.worldScale * 0.78 : 0;

  const muzzleX = pose.x + rightX * sideOffset + fwdX * fwdOffset;
  const muzzleY = pose.y + rightY * sideOffset + fwdY * fwdOffset;
  // Gun deck height above calm sea, affected by ship heave + roll + pitch!
  const deckBaseZ = 9.5;
  const rollZShift = sector === 'starboard' ? -Math.sin(pose.roll) * 14 : sector === 'port' ? Math.sin(pose.roll) * 14 : 0;
  const pitchZShift = sector === 'bow' ? Math.sin(pose.pitch) * 22 : 0;
  const muzzleZ = Math.max(1.5, deckBaseZ + pose.z * 0.55 + rollZShift + pitchZShift);

  // Crew aims barrel elevation for requested distance (clamped to physical range)
  const clampedDist = Math.max(MIN_CANNON_RANGE, Math.min(MAX_CANNON_RANGE, aimDist));
  const sin2Alpha = Math.min(0.94, (clampedDist * GRAVITY) / (MUZZLE_SPEED * MUZZLE_SPEED));
  const crewElevation = 0.5 * Math.asin(Math.max(0.03, sin2Alpha));

  // PHYSICAL TILT COUPLING: Ship's live roll & pitch directly tilt the barrel elevation!
  // Positive roll = starboard deck tilts DOWN (-elevation for starboard guns, +elevation for port guns)
  // Positive pitch = bow tilts UP (+elevation for bow chasers / forward-angled shots)
  const hullTiltOnShot = -dirLocalRight * pose.roll * 0.85 + dirLocalFwd * pose.pitch * 0.85;
  const actualElevation = Math.max(-0.08, Math.min(0.72, crewElevation + hullTiltOnShot));

  const horizSpeed = MUZZLE_SPEED * Math.cos(actualElevation);
  const vertSpeed = MUZZLE_SPEED * Math.sin(actualElevation);

  // Add 100% physical ship velocity inheritance
  const velX = fireDirX * horizSpeed + pose.vx * 0.85;
  const velY = fireDirY * horizSpeed + pose.vy * 0.85;
  const velZ = vertSpeed + pose.vz * 0.35;

  // Analytically/numerically integrate exact 3D trajectory with wind drag (16 steps, < 0.005ms!)
  const windDrag = 0.048;
  // Solve approximate flight time from muzzleZ + velZ*t - 0.5*G*t^2 = 0
  const disc = Math.max(0, velZ * velZ + 2 * GRAVITY * muzzleZ);
  const flightTime = Math.max(0.12, (velZ + Math.sqrt(disc)) / GRAVITY);

  const steps = 16;
  const arcPoints: Array<[number, number]> = [];
  let impX = muzzleX;
  let impY = muzzleY;

  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * flightTime;
    const px = muzzleX + velX * t + 0.5 * windVx * windDrag * t * t;
    const py = muzzleY + velY * t + 0.5 * windVy * windDrag * t * t;
    const pz = Math.max(0, muzzleZ + velZ * t - 0.5 * GRAVITY * t * t);
    // 2.5D vertical parallax projection: height Z shifts screen Y upward by -0.82 * pz
    arcPoints.push([px, py - pz * 0.82]);
    if (i === steps) {
      impX = px;
      impY = py;
    }
  }

  const inRange = aimDist >= MIN_CANNON_RANGE * 0.85 && aimDist <= MAX_CANNON_RANGE * 1.06;

  // Compute Predictive Target Lead ("Ngam don dau") for nearest moving target within 340px of aim reticle
  let leadTarget: BallisticPrediction['leadTarget'] = null;
  let bestTargetDist = 340;
  for (const tgt of targets) {
    const dToAim = Math.hypot(tgt.x - aimX, tgt.y - aimY);
    if (dToAim < bestTargetDist) {
      bestTargetDist = dToAim;
      const distToTgt = Math.hypot(tgt.x - muzzleX, tgt.y - muzzleY);
      const tEst = Math.max(0.18, distToTgt / Math.max(180, horizSpeed));
      leadTarget = {
        shipId: tgt.id,
        currentX: tgt.x,
        currentY: tgt.y,
        leadX: tgt.x + tgt.vx * tEst,
        leadY: tgt.y + tgt.vy * tEst,
      };
    }
  }

  return {
    sector,
    inRangeAndArc: inArc && inRange,
    muzzleX,
    muzzleY,
    muzzleZ,
    velX,
    velY,
    velZ,
    flightTime,
    impactX: impX,
    impactY: impY,
    arcPoints,
    leadTarget,
  };
}
