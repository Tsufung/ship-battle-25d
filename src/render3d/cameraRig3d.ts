/**
 * ShipBattle — Unified 3-Mode 3D Camera Controller (`TOP_DOWN`, `CHASE`, `CINEMATIC`)
 *
 * Modes (all 3 share the exact same live 6DOF gameplay & simulation!):
 * 1. `top_down`: Carbon ART LOCK steep 2.5D overhead tactical view (~68° pitch)
 * 2. `chase`: Third-Person Chase behind & slightly above the player ship's stern (Rogue Tide Rescue feel!)
 *    -> You feel the ship climb towering 3D Gerstner slopes, crest peaks, and see Rogue Waves looming ahead!
 * 3. `cinematic`: Low-oblique 3/4 dynamic naval broadside camera (~32° elevation)
 *
 * Features:
 * - Silky critically-damped transition when switching camera modes (zero snap!)
 * - Pinch / Wheel Zoom (`zoomScale`: 0.55 .. 1.75) & optional Drag Orbit / Pan
 * - Hard Anti-Clipping Guard: dynamically queries live 3D Gerstner wave height + SDF island terrain height
 *   at the camera's 3D world position so the lens NEVER clips underwater or inside an island cliff!
 */

import * as THREE from 'three';
import type { NavalCollisionWorld } from '../physics/collisionWorld';
import type { GerstnerWaveField } from '../physics/gerstnerWaves';
import type { Pose6DOF } from '../sim/navalSimulation';

export type CameraViewMode = 'top_down' | 'chase' | 'cinematic';

export const CAMERA_MODE_LABELS: Record<CameraViewMode, string> = {
  top_down: '🗺️ Top-Down 2.5D',
  chase: '⚓ Góc Nhìn Sau Lái (Chase)',
  cinematic: '🎬 Điện Ảnh Chéo',
};

export class NavalCameraRig3D {
  public readonly camera: THREE.PerspectiveCamera;
  public mode: CameraViewMode = 'chase';
  public followShip = true;

  public zoomScale = 1.0;
  public targetZoomScale = 1.0;
  /** User orbit azimuth offset around ship in Chase / Cinematic modes */
  public orbitYawOffset = 0;
  public orbitPitchOffset = 0;

  private currPos = new THREE.Vector3(-120, 260, 280);
  private currLook = new THREE.Vector3(-115, 10, 65);
  private smoothedShipHeading = 0;
  private initialized = false;

  // Free pan offset in Top-Down mode
  private panOffsetX = 0;
  private panOffsetZ = 0;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(46, aspect, 2.5, 11000);
  }

  public resize(width: number, height: number): void {
    this.camera.aspect = Math.max(0.4, width / Math.max(1, height));
    // Slightly wider vertical FOV in narrow mobile portrait so full broadside & horizon fit naturally!
    const isPortrait = this.camera.aspect < 0.85;
    this.camera.fov = isPortrait ? 56 : 46;
    this.camera.updateProjectionMatrix();
  }

  public setMode(next: CameraViewMode): void {
    this.mode = next;
    this.orbitYawOffset = 0;
    this.orbitPitchOffset = 0;
    if (next !== 'top_down') {
      this.panOffsetX = 0;
      this.panOffsetZ = 0;
      this.followShip = true;
    }
  }

  public cycleMode(): CameraViewMode {
    const order: CameraViewMode[] = ['chase', 'top_down', 'cinematic'];
    const next = order[(order.indexOf(this.mode) + 1) % order.length];
    this.setMode(next);
    return next;
  }

  public zoomBy(factor: number): void {
    this.targetZoomScale = Math.max(0.52, Math.min(1.85, this.targetZoomScale * factor));
  }

  public addDragDelta(dxPx: number, dyPx: number): void {
    if (this.mode === 'top_down') {
      const panScale = 0.95 * this.zoomScale;
      this.panOffsetX = Math.max(-1200, Math.min(1200, this.panOffsetX - dxPx * panScale));
      this.panOffsetZ = Math.max(-950, Math.min(950, this.panOffsetZ - dyPx * panScale));
    } else {
      this.orbitYawOffset -= dxPx * 0.0055;
      this.orbitPitchOffset = Math.max(-0.22, Math.min(0.45, this.orbitPitchOffset + dyPx * 0.0035));
    }
  }

  public recenterOnShip(): void {
    this.panOffsetX = 0;
    this.panOffsetZ = 0;
    this.orbitYawOffset = 0;
    this.orbitPitchOffset = 0;
    this.followShip = true;
  }

  public update(
    dt: number,
    shipPose: Pose6DOF,
    simTime: number,
    waves: GerstnerWaveField,
    collisions: NavalCollisionWorld,
    cameraShake: number
  ): void {
    this.zoomScale += (this.targetZoomScale - this.zoomScale) * Math.min(1, dt * 8.0);

    // Smoothly track ship heading for Chase camera (gives heavy naval momentum without rigid snap!)
    let hDiff = shipPose.heading - this.smoothedShipHeading;
    while (hDiff > Math.PI) hDiff -= Math.PI * 2;
    while (hDiff < -Math.PI) hDiff += Math.PI * 2;
    this.smoothedShipHeading += hDiff * Math.min(1, dt * 3.6);

    const sx = shipPose.x;
    const sy = shipPose.z; // Vertical height
    const sz = shipPose.y;

    let desiredPosX = sx;
    let desiredPosY = sy + 400;
    let desiredPosZ = sz + 180;
    let desiredLookX = sx;
    let desiredLookY = sy + 14;
    let desiredLookZ = sz;

    if (this.mode === 'top_down') {
      // Carbon ART LOCK 2.5D Oblique Top-Down (~70° overhead)
      const fx = sx + this.panOffsetX;
      const fz = sz + this.panOffsetZ;
      const dist = 580 * this.zoomScale;
      desiredPosX = fx;
      desiredPosY = dist * 0.92;
      desiredPosZ = fz + dist * 0.36;
      desiredLookX = fx;
      desiredLookY = 4;
      desiredLookZ = fz - 12;
    } else if (this.mode === 'chase') {
      // Rogue Tide Rescue Third-Person Chase Camera: behind stern, framing full 3D hull, sails & horizon ahead!
      const yaw = this.smoothedShipHeading + this.orbitYawOffset;
      const fwdX = Math.sin(yaw);
      const fwdZ = -Math.cos(yaw);
      const portraitBoost = this.camera.aspect < 0.85 ? 1.24 : 1.0;

      const backDist = (235 + this.orbitPitchOffset * 70) * this.zoomScale * portraitBoost;
      const elev = (94 + this.orbitPitchOffset * 105) * this.zoomScale * portraitBoost;

      desiredPosX = sx - fwdX * backDist;
      desiredPosY = sy * 0.55 + elev;
      desiredPosZ = sz - fwdZ * backDist;

      desiredLookX = sx + fwdX * 82;
      desiredLookY = sy * 0.65 + 22;
      desiredLookZ = sz + fwdZ * 82;
    } else {
      // Cinematic 3/4 Oblique Broadside Camera
      const yaw = this.smoothedShipHeading * 0.35 + 0.72 + this.orbitYawOffset;
      const dist = 285 * this.zoomScale;
      const elev = (128 + this.orbitPitchOffset * 110) * this.zoomScale;

      desiredPosX = sx - Math.sin(yaw) * dist;
      desiredPosY = sy * 0.4 + elev;
      desiredPosZ = sz + Math.cos(yaw) * dist;

      desiredLookX = sx;
      desiredLookY = sy * 0.5 + 20;
      desiredLookZ = sz;
    }

    // ==================== ANTI-CLIPPING GUARD (NEVER CLIP INTO WAVES OR ISLANDS!) ====================
    const cq = collisions.query(desiredPosX, desiredPosZ);
    const waveAtCam = waves.sample(desiredPosX, desiredPosZ, simTime, cq.shelter).height;
    let minSafeHeight = waveAtCam + 8.5;
    if (cq.solidDist < 28) {
      // Camera is over or near an island / cliff / lighthouse -> lift smoothly above island relief!
      const islandHeight = cq.solidDist < 0 ? Math.min(48, 12 - cq.solidDist * 0.45) : 10;
      minSafeHeight = Math.max(minSafeHeight, islandHeight + 14);
    }
    if (desiredPosY < minSafeHeight) {
      desiredPosY = minSafeHeight;
    }

    if (!this.initialized) {
      this.currPos.set(desiredPosX, desiredPosY, desiredPosZ);
      this.currLook.set(desiredLookX, desiredLookY, desiredLookZ);
      this.initialized = true;
    } else {
      const lerpPos = Math.min(1, dt * 6.5);
      const lerpLook = Math.min(1, dt * 9.0);
      this.currPos.x += (desiredPosX - this.currPos.x) * lerpPos;
      this.currPos.y += (desiredPosY - this.currPos.y) * lerpPos;
      this.currPos.z += (desiredPosZ - this.currPos.z) * lerpPos;

      this.currLook.x += (desiredLookX - this.currLook.x) * lerpLook;
      this.currLook.y += (desiredLookY - this.currLook.y) * lerpLook;
      this.currLook.z += (desiredLookZ - this.currLook.z) * lerpLook;
    }

    // Final safety clamp on interpolated position against instantaneous wave crest
    const instantWave = waves.sample(this.currPos.x, this.currPos.z, simTime, 0).height;
    if (this.currPos.y < instantWave + 6.0) {
      this.currPos.y = instantWave + 6.0;
    }

    const shakeX = cameraShake > 0.05 ? Math.sin(simTime * 47) * cameraShake * 0.65 : 0;
    const shakeY = cameraShake > 0.05 ? Math.cos(simTime * 53) * cameraShake * 0.55 : 0;

    this.camera.position.set(this.currPos.x + shakeX, this.currPos.y + shakeY, this.currPos.z);
    this.camera.lookAt(this.currLook);
  }
}
